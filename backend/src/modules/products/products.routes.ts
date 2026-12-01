import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { pool } from '../../db/pool.js'
import { abortTransaction, withTransaction, type DbClient } from '../../db/transaction.js'
import { requireOrganizationRole } from '../../security/authorization.js'
import { imageUrlBelongsTo, isAcceptableImageUrl, removeImageIfUnused } from '../../media/product-images.js'

const allowedProductUnits = ['unit', 'kg', 'g', 'l', 'ml', 'box', 'portion'] as const
const allowedProductTypes = ['raw_material', 'finished_product'] as const

const productUnitSchema = z.enum(allowedProductUnits)
const productTypeSchema = z.enum(allowedProductTypes)

const listProductsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  productType: productTypeSchema.optional(),
  // Mision 9.3: buscador de productos del pedido.
  sellable: z.literal('true').optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})

const productIdParamsSchema = z.object({
  id: z.string().uuid(),
})

// Solo http(s): z.string().url() acepta tambien javascript:, data: y file: (mision 7.1).
// Desde la 8.7 tambien una foto subida a la propia API (/api/uploads/products/...).
const imageUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine((value) => value === '' || isAcceptableImageUrl(value), { message: 'La imagen debe ser una URL http o https.' })

const createProductSchema = z.object({
  name: z.string().trim().min(2).max(160),
  sku: z.string().trim().min(1).max(80).optional(),
  unit: productUnitSchema.default('unit'),
  productType: productTypeSchema.default('raw_material'),
  cost: z.coerce.number().min(0).default(0),
  categoryId: z.string().uuid().nullable().optional(),
  isSellable: z.boolean().default(false),
  isCatalogVisible: z.boolean().default(false),
  salePrice: z.coerce.number().min(0).nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  imageUrl: imageUrlSchema.nullable().optional(),
}).refine((input) => !input.isCatalogVisible || input.isSellable, {
  path: ['isCatalogVisible'],
  message: 'Un producto visible en el catálogo debe ser vendible.',
})

const updateProductSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    sku: z.string().trim().max(80).nullable().optional(),
    unit: productUnitSchema.optional(),
    productType: productTypeSchema.optional(),
    cost: z.coerce.number().min(0).optional(),
    categoryId: z.string().uuid().nullable().optional(),
    isSellable: z.boolean().optional(),
    isCatalogVisible: z.boolean().optional(),
    salePrice: z.coerce.number().min(0).nullable().optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    imageUrl: imageUrlSchema.nullable().optional(),
  })
  .refine((input) => Object.keys(input).length > 0, {
    message: 'Debe enviar al menos un campo para actualizar.',
  })

const updateProductStatusSchema = z.object({
  isActive: z.boolean(),
})

const productCutOptionParamsSchema = z.object({
  id: z.string().uuid(),
  optionId: z.string().uuid(),
})

const createProductCutOptionSchema = z.object({
  cutTypeId: z.string().uuid(),
  isDefault: z.boolean().default(false),
  priceModifier: z.coerce.number().min(0).default(0),
  sortOrder: z.coerce.number().int().min(0).default(0),
})

const updateProductCutOptionSchema = z
  .object({
    isDefault: z.boolean().optional(),
    isActive: z.boolean().optional(),
    priceModifier: z.coerce.number().min(0).optional(),
    sortOrder: z.coerce.number().int().min(0).optional(),
  })
  .refine((input) => Object.keys(input).length > 0, {
    message: 'Debe enviar al menos un campo para actualizar.',
  })

function normalizeSku(sku: string | null | undefined) {
  if (sku === undefined || sku === null) {
    return null
  }

  const normalized = sku.trim()
  return normalized.length ? normalized : null
}

function normalizeOptionalText(value: string | null | undefined) {
  return normalizeSku(value)
}

function isUniqueViolation(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

function productUniqueMessage(error: unknown) {
  const constraint = typeof error === 'object' && error !== null && 'constraint' in error ? String(error.constraint) : ''
  return constraint === 'products_org_name_ci_unique'
    ? 'Ya existe un producto con ese nombre (puede estar inactivo). Usá otro nombre o reactivá el existente.'
    : 'Ya existe un producto con ese SKU.'
}

async function categoryExistsAndIsActive(
  client: DbClient,
  organizationId: string,
  categoryId: string,
) {
  const categoryResult = await client.query(
    `SELECT id
     FROM product_categories
     WHERE organization_id = $1
       AND id = $2
       AND is_active = true
     LIMIT 1`,
    [organizationId, categoryId],
  )

  return Boolean(categoryResult.rows[0])
}

async function getCategoryName(client: DbClient, organizationId: string, categoryId: string) {
  const categoryResult = await client.query<{ name: string }>(
    `SELECT name
     FROM product_categories
     WHERE organization_id = $1
       AND id = $2
     LIMIT 1`,
    [organizationId, categoryId],
  )

  return categoryResult.rows[0]?.name ?? null
}

async function getProductCutOptions(client: DbClient, organizationId: string, productId: string) {
  const result = await client.query(
    `SELECT
       pco.id,
       pco.product_id AS "productId",
       pco.cut_type_id AS "cutTypeId",
       ct.name AS "cutTypeName",
       ct.is_active AS "cutTypeIsActive",
       pco.is_default AS "isDefault",
       pco.is_active AS "isActive",
       pco.price_modifier AS "priceModifier",
       pco.sort_order AS "sortOrder",
       pco.created_at AS "createdAt",
       pco.updated_at AS "updatedAt"
     FROM product_cut_options pco
     JOIN cut_types ct
       ON ct.id = pco.cut_type_id
      AND ct.organization_id = pco.organization_id
     WHERE pco.organization_id = $1
       AND pco.product_id = $2
     ORDER BY pco.sort_order ASC, ct.name ASC`,
    [organizationId, productId],
  )

  return result.rows
}

function isCommercialFieldUpdate(input: z.infer<typeof updateProductSchema>) {
  return (
    input.isSellable !== undefined ||
    input.isCatalogVisible !== undefined ||
    input.salePrice !== undefined
  )
}

export const productsRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    '/',
    { preHandler: requireOrganizationRole('owner', 'admin', 'operator', 'viewer') },
    async (request) => {
      const query = listProductsQuerySchema.parse(request.query)
      const organizationId = request.organizationAccess!.organization.id
      const page = query.page
      const pageSize = query.pageSize
      const searchTerm = query.q?.trim()

      const whereClauses = ['p.organization_id = $1']
      const params: Array<string | number | boolean> = [organizationId]

      if (query.status === 'active') {
        whereClauses.push('p.is_active = true')
      } else if (query.status === 'inactive') {
        whereClauses.push('p.is_active = false')
      }

      if (query.productType) {
        params.push(query.productType)
        whereClauses.push(`p.product_type = $${params.length}`)
      }

      if (query.sellable) {
        whereClauses.push('p.is_sellable = true')
      }

      if (searchTerm) {
        params.push(`%${searchTerm}%`)
        const searchPlaceholder = `$${params.length}`
        whereClauses.push(
          `(p.name ILIKE ${searchPlaceholder} OR COALESCE(p.sku, '') ILIKE ${searchPlaceholder})`,
        )
      }

      const whereSql = `WHERE ${whereClauses.join(' AND ')}`

      const totalResult = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM products p
         ${whereSql}`,
        params,
      )
      const total = Number(totalResult.rows[0]?.total ?? 0)
      const offset = (page - 1) * pageSize

      const listParams = [...params, pageSize, offset]
      const limitPlaceholder = `$${listParams.length - 1}`
      const offsetPlaceholder = `$${listParams.length}`

      const result = await pool.query(
        `SELECT
           p.id,
           p.name,
           p.sku,
           p.unit,
           p.product_type AS "productType",
           p.cost,
           p.is_sellable AS "isSellable",
           p.is_catalog_visible AS "isCatalogVisible",
           p.sale_price AS "salePrice",
           p.description,
           p.image_url AS "imageUrl",
           p.category_id AS "categoryId",
           c.name AS "categoryName",
           p.is_active AS "isActive",
           p.created_at AS "createdAt"
         FROM products p
         LEFT JOIN product_categories c
           ON c.id = p.category_id
          AND c.organization_id = p.organization_id
         ${whereSql}
         ORDER BY p.name ASC
         LIMIT ${limitPlaceholder}
         OFFSET ${offsetPlaceholder}`,
        listParams,
      )

      const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize)

      return {
        products: result.rows,
        pagination: {
          total,
          page,
          pageSize,
          totalPages,
        },
      }
    },
  )

  app.get(
    '/:id',
    { preHandler: requireOrganizationRole('owner', 'admin', 'operator', 'viewer') },
    async (request, reply) => {
      const { id } = productIdParamsSchema.parse(request.params)
      const organizationId = request.organizationAccess!.organization.id

      const result = await pool.query(
        `SELECT
           p.id,
           p.name,
           p.sku,
           p.unit,
           p.product_type AS "productType",
           p.cost,
           p.is_sellable AS "isSellable",
           p.is_catalog_visible AS "isCatalogVisible",
           p.sale_price AS "salePrice",
           p.description,
           p.image_url AS "imageUrl",
           p.category_id AS "categoryId",
           c.name AS "categoryName",
           p.is_active AS "isActive",
           p.created_at AS "createdAt"
         FROM products p
         LEFT JOIN product_categories c
           ON c.id = p.category_id
          AND c.organization_id = p.organization_id
         WHERE p.organization_id = $1
           AND p.id = $2
         LIMIT 1`,
        [organizationId, id],
      )

      const product = result.rows[0]

      if (!product) {
        return reply.code(404).send({ message: 'Producto no encontrado.' })
      }

      product.cutOptions = await getProductCutOptions(pool, organizationId, id)

      return { product }
    },
  )

  app.post(
    '/',
    { preHandler: requireOrganizationRole('owner', 'admin', 'operator') },
    async (request, reply) => {
      const input = createProductSchema.parse(request.body)
      const organizationId = request.organizationAccess!.organization.id
      if (!imageUrlBelongsTo(input.imageUrl, organizationId)) {
        return reply.code(400).send({ message: 'Esa foto pertenece a otro negocio.' })
      }
      try {
        const product = await withTransaction(async (client) => {
          if (input.categoryId) {
            const categoryExists = await categoryExistsAndIsActive(client, organizationId, input.categoryId)
            if (!categoryExists) {
              abortTransaction(404, { message: 'Categoría no encontrada.' })
            }
          }

          const sku = normalizeSku(input.sku)
          const result = await client.query(
            `INSERT INTO products (
               organization_id,
               name,
               sku,
               unit,
               product_type,
               cost,
               category_id,
               is_sellable,
               is_catalog_visible,
               sale_price,
               description,
               image_url
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             RETURNING
               id,
               name,
               sku,
               unit,
               product_type AS "productType",
               cost,
               is_sellable AS "isSellable",
               is_catalog_visible AS "isCatalogVisible",
               sale_price AS "salePrice",
               description,
               image_url AS "imageUrl",
               category_id AS "categoryId",
               is_active AS "isActive",
               created_at AS "createdAt"`,
            [
              organizationId,
              input.name,
              sku,
              input.unit,
              input.productType,
              input.cost,
              input.categoryId ?? null,
              input.isSellable,
              input.isCatalogVisible,
              input.salePrice ?? null,
              normalizeOptionalText(input.description),
              normalizeOptionalText(input.imageUrl),
            ],
          )

          const product = result.rows[0]
          product.categoryName = product.categoryId
            ? await getCategoryName(client, organizationId, product.categoryId)
            : null

          return product
        })

        return reply.code(201).send({ product })
      } catch (error: unknown) {
        if (isUniqueViolation(error)) {
          return reply.code(409).send({ message: productUniqueMessage(error) })
        }
        throw error
      }
    },
  )

  app.patch(
    '/:id',
    { preHandler: requireOrganizationRole('owner', 'admin', 'operator') },
    async (request, reply) => {
      const { id } = productIdParamsSchema.parse(request.params)
      const input = updateProductSchema.parse(request.body)
      const organizationId = request.organizationAccess!.organization.id
      if (!imageUrlBelongsTo(input.imageUrl, organizationId)) {
        return reply.code(400).send({ message: 'Esa foto pertenece a otro negocio.' })
      }
      // Foto anterior: si se reemplaza por otra (o se quita), se borra al terminar (mision 8.7).
      let previousImageUrl: string | null = null

      const assignments: string[] = []
      const values: Array<string | number | boolean | null> = [organizationId, id]

      if (input.name !== undefined) {
        values.push(input.name)
        assignments.push(`name = $${values.length}`)
      }

      if (input.sku !== undefined) {
        values.push(normalizeSku(input.sku))
        assignments.push(`sku = $${values.length}`)
      }

      if (input.unit !== undefined) {
        values.push(input.unit)
        assignments.push(`unit = $${values.length}`)
      }

      if (input.productType !== undefined) {
        values.push(input.productType)
        assignments.push(`product_type = $${values.length}`)
      }

      if (input.cost !== undefined) {
        values.push(input.cost)
        assignments.push(`cost = $${values.length}`)
      }

      if (input.categoryId !== undefined) {
        values.push(input.categoryId)
        assignments.push(`category_id = $${values.length}`)
      }

      if (input.isSellable !== undefined) {
        values.push(input.isSellable)
        assignments.push(`is_sellable = $${values.length}`)
      }

      if (input.isCatalogVisible !== undefined) {
        values.push(input.isCatalogVisible)
        assignments.push(`is_catalog_visible = $${values.length}`)
      }

      if (input.salePrice !== undefined) {
        values.push(input.salePrice)
        assignments.push(`sale_price = $${values.length}`)
      }

      if (input.description !== undefined) {
        values.push(normalizeOptionalText(input.description))
        assignments.push(`description = $${values.length}`)
      }

      if (input.imageUrl !== undefined) {
        values.push(normalizeOptionalText(input.imageUrl))
        assignments.push(`image_url = $${values.length}`)
      }

      assignments.push('updated_at = NOW()')

      try {
        const response = await withTransaction(async (client) => {
          if (input.imageUrl !== undefined) {
            const current = await client.query<{ imageUrl: string | null }>(
              `SELECT image_url AS "imageUrl" FROM products WHERE organization_id = $1 AND id = $2 FOR NO KEY UPDATE`,
              [organizationId, id],
            )
            previousImageUrl = current.rows[0]?.imageUrl ?? null
          }

          if (input.categoryId) {
            const categoryExists = await categoryExistsAndIsActive(client, organizationId, input.categoryId)
            if (!categoryExists) {
              abortTransaction(404, { message: 'Categoría no encontrada.' })
            }
          }

          if (isCommercialFieldUpdate(input)) {
            const currentProductResult = await client.query<{
              isActive: boolean
              isSellable: boolean
              isCatalogVisible: boolean
            }>(
              `SELECT
                 is_active AS "isActive",
                 is_sellable AS "isSellable",
                 is_catalog_visible AS "isCatalogVisible"
               FROM products
               WHERE organization_id = $1
                 AND id = $2
               LIMIT 1`,
              [organizationId, id],
            )
            const currentProduct = currentProductResult.rows[0]

            if (!currentProduct) {
              abortTransaction(404, { message: 'Producto no encontrado.' })
            }

            if (!currentProduct.isActive) {
              abortTransaction(400, { message: 'Un producto inactivo no acepta nueva configuracion comercial.' })
            }

            const nextIsSellable = input.isSellable ?? currentProduct.isSellable
            const nextIsCatalogVisible = input.isCatalogVisible ?? currentProduct.isCatalogVisible

            if (!nextIsSellable && nextIsCatalogVisible) {
              abortTransaction(400, { message: 'Un producto visible en el catálogo debe ser vendible.' })
            }
          }

          const result = await client.query(
            `UPDATE products
             SET ${assignments.join(', ')}
             WHERE organization_id = $1
               AND id = $2
             RETURNING
               id,
               name,
               sku,
               unit,
               product_type AS "productType",
               cost,
               is_sellable AS "isSellable",
               is_catalog_visible AS "isCatalogVisible",
               sale_price AS "salePrice",
               description,
               image_url AS "imageUrl",
               category_id AS "categoryId",
               is_active AS "isActive",
               created_at AS "createdAt"`,
            values,
          )

          const product = result.rows[0]
          if (!product) {
            abortTransaction(404, { message: 'Producto no encontrado.' })
          }

          product.categoryName = product.categoryId
            ? await getCategoryName(client, organizationId, product.categoryId)
            : null

          return { product }
        })
        if (previousImageUrl && previousImageUrl !== response.product.imageUrl) {
          await removeImageIfUnused(previousImageUrl, organizationId).catch((error) =>
            request.log.warn({ err: error }, 'No se pudo borrar la foto anterior del producto.'),
          )
        }
        return response
      } catch (error: unknown) {
        if (isUniqueViolation(error)) {
          return reply.code(409).send({ message: productUniqueMessage(error) })
        }
        throw error
      }
    },
  )

  app.patch(
    '/:id/status',
    { preHandler: requireOrganizationRole('owner', 'admin', 'operator') },
    async (request, reply) => {
      const { id } = productIdParamsSchema.parse(request.params)
      const input = updateProductStatusSchema.parse(request.body)
      const organizationId = request.organizationAccess!.organization.id

      const result = await pool.query(
        `UPDATE products
         SET is_active = $3,
             updated_at = NOW()
         WHERE organization_id = $1
           AND id = $2
         RETURNING
           id,
           name,
           sku,
           unit,
           product_type AS "productType",
           cost,
           is_sellable AS "isSellable",
           is_catalog_visible AS "isCatalogVisible",
           sale_price AS "salePrice",
           description,
           image_url AS "imageUrl",
           category_id AS "categoryId",
           is_active AS "isActive",
           created_at AS "createdAt"`,
        [organizationId, id, input.isActive],
      )

      const product = result.rows[0]
      if (!product) {
        return reply.code(404).send({ message: 'Producto no encontrado.' })
      }

      product.categoryName = product.categoryId
        ? await getCategoryName(pool, organizationId, product.categoryId)
        : null

      return { product }
    },
  )

  app.get(
    '/:id/cut-options',
    { preHandler: requireOrganizationRole('owner', 'admin', 'operator', 'viewer') },
    async (request, reply) => {
      const { id } = productIdParamsSchema.parse(request.params)
      const organizationId = request.organizationAccess!.organization.id

      const productResult = await pool.query(
        `SELECT id
         FROM products
         WHERE organization_id = $1
           AND id = $2
         LIMIT 1`,
        [organizationId, id],
      )

      if (!productResult.rows[0]) {
        return reply.code(404).send({ message: 'Producto no encontrado.' })
      }

      return { cutOptions: await getProductCutOptions(pool, organizationId, id) }
    },
  )

  app.post(
    '/:id/cut-options',
    { preHandler: requireOrganizationRole('owner', 'admin', 'operator') },
    async (request, reply) => {
      const { id } = productIdParamsSchema.parse(request.params)
      const input = createProductCutOptionSchema.parse(request.body)
      const organizationId = request.organizationAccess!.organization.id

      try {
        const created = await withTransaction(async (client) => {

          const productResult = await client.query<{ id: string; isActive: boolean }>(
            `SELECT id, is_active AS "isActive"
             FROM products
             WHERE organization_id = $1
               AND id = $2
             LIMIT 1`,
            [organizationId, id],
          )
          const product = productResult.rows[0]

          if (!product) {
            abortTransaction(404, { message: 'Producto no encontrado.' })
          }

          if (!product.isActive) {
            abortTransaction(400, { message: 'Un producto inactivo no acepta nueva configuracion comercial.' })
          }

          const cutTypeResult = await client.query<{ id: string }>(
            `SELECT id
             FROM cut_types
             WHERE organization_id = $1
               AND id = $2
               AND is_active = true
             LIMIT 1`,
            [organizationId, input.cutTypeId],
          )

          if (!cutTypeResult.rows[0]) {
            abortTransaction(400, { message: 'No se puede asignar un tipo de corte inexistente o inactivo.' })
          }

          if (input.isDefault) {
            await client.query(
              `UPDATE product_cut_options
               SET is_default = false,
                   updated_at = NOW()
               WHERE organization_id = $1
                 AND product_id = $2
                 AND is_active = true`,
              [organizationId, id],
            )
          }

          const result = await client.query(
            `INSERT INTO product_cut_options (
               organization_id,
               product_id,
               cut_type_id,
               is_default,
               price_modifier,
               sort_order
             )
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id`,
            [
              organizationId,
              id,
              input.cutTypeId,
              input.isDefault,
              input.priceModifier,
              input.sortOrder,
            ],
          )

          const cutOptions = await getProductCutOptions(client, organizationId, id)
          const cutOption = cutOptions.find((option: { id: string }) => option.id === result.rows[0].id)

          return { cutOption, cutOptions }
        })

        return reply.code(201).send(created)
      } catch (error: unknown) {
        if (isUniqueViolation(error)) {
          return reply.code(409).send({ message: 'Ese corte ya está asignado al producto.' })
        }
        throw error
      }
    },
  )

  app.patch(
    '/:id/cut-options/:optionId',
    { preHandler: requireOrganizationRole('owner', 'admin', 'operator') },
    async (request, reply) => {
      const { id, optionId } = productCutOptionParamsSchema.parse(request.params)
      const input = updateProductCutOptionSchema.parse(request.body)
      const organizationId = request.organizationAccess!.organization.id

      try {
        return await withTransaction(async (client) => {

          const productResult = await client.query<{ isActive: boolean }>(
            `SELECT is_active AS "isActive"
             FROM products
             WHERE organization_id = $1
               AND id = $2
             LIMIT 1`,
            [organizationId, id],
          )
          const product = productResult.rows[0]

          if (!product) {
            abortTransaction(404, { message: 'Producto no encontrado.' })
          }

          if (!product.isActive) {
            abortTransaction(400, { message: 'Un producto inactivo no acepta nueva configuracion comercial.' })
          }

          const optionResult = await client.query<{
            id: string
            cutTypeId: string
            isActive: boolean
            isDefault: boolean
          }>(
            `SELECT
               id,
               cut_type_id AS "cutTypeId",
               is_active AS "isActive",
               is_default AS "isDefault"
             FROM product_cut_options
             WHERE organization_id = $1
               AND product_id = $2
               AND id = $3
             LIMIT 1`,
            [organizationId, id, optionId],
          )
          const option = optionResult.rows[0]

          if (!option) {
            abortTransaction(404, { message: 'Opción de corte no encontrada.' })
          }

          const nextIsActive = input.isActive ?? option.isActive
          const nextIsDefault = nextIsActive ? input.isDefault ?? option.isDefault : false

          if (nextIsActive) {
            const cutTypeResult = await client.query(
              `SELECT id
               FROM cut_types
               WHERE organization_id = $1
                 AND id = $2
                 AND is_active = true
               LIMIT 1`,
              [organizationId, option.cutTypeId],
            )

            if (!cutTypeResult.rows[0]) {
              abortTransaction(400, { message: 'No se puede activar una opción con un tipo de corte inactivo.' })
            }
          }

          if (nextIsDefault) {
            await client.query(
              `UPDATE product_cut_options
               SET is_default = false,
                   updated_at = NOW()
               WHERE organization_id = $1
                 AND product_id = $2
                 AND id <> $3
                 AND is_active = true`,
              [organizationId, id, optionId],
            )
          }

          const assignments: string[] = ['is_active = $4', 'is_default = $5', 'updated_at = NOW()']
          const values: Array<string | number | boolean> = [
            organizationId,
            id,
            optionId,
            nextIsActive,
            nextIsDefault,
          ]

          if (input.priceModifier !== undefined) {
            values.push(input.priceModifier)
            assignments.push(`price_modifier = $${values.length}`)
          }

          if (input.sortOrder !== undefined) {
            values.push(input.sortOrder)
            assignments.push(`sort_order = $${values.length}`)
          }

          const result = await client.query(
            `UPDATE product_cut_options
             SET ${assignments.join(', ')}
             WHERE organization_id = $1
               AND product_id = $2
               AND id = $3
             RETURNING id`,
            values,
          )

          const cutOptions = await getProductCutOptions(client, organizationId, id)
          const cutOption = cutOptions.find((entry: { id: string }) => entry.id === result.rows[0].id)

          return { cutOption, cutOptions }
        })
      } catch (error: unknown) {
        if (isUniqueViolation(error)) {
          return reply.code(409).send({ message: 'El producto ya tiene un corte por defecto activo.' })
        }
        throw error
      }
    },
  )
}
