// Mision 9.5: regresion completa. Negocio nuevo desde cero, por las pantallas, con los opcionales
// vacios. API en UTC, navegador en ingles con hora de Paraguay, web y API en el mismo origen.
import http from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { extname, join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'

const [root, playwrightPath, dist, scratch] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(playwrightPath)
const backend = join(root, 'backend'), shots = join(scratch, 'capturas', 'regresion')
const sharp = createRequire(join(backend, 'package.json'))('sharp')
mkdirSync(shots, { recursive: true })

const DB = 'gastronexo_qa95', API = 3200, WEB = 5200, origin = `http://localhost:${WEB}`
const uploads = join(scratch, 'uploads-95')
const env = {
  ...process.env, TZ: 'UTC', NODE_ENV: 'development', PORT: String(API),
  DATABASE_URL: `postgresql://gastronexo:gastronexo-dev@localhost:5432/${DB}`,
  JWT_SECRET: 'qa95-Zk3v9QpLx7Rt2Wm8Yb4Nc6Hd1Jf5Gs0', JWT_EXPIRES_IN: '8h', FRONTEND_ORIGIN: origin, PUBLIC_APP_URL: origin,
  NOTIFICATIONS_WORKER_ENABLED: 'false', AUTH_REGISTER_MAX_PER_HOUR: '100', AUTH_LOGIN_MAX_ATTEMPTS: '100',
  // Solo la API descartable de QA: simula la IP del comprador que aporta el ingress de producción.
  CLIENT_IP_HEADER: 'x-qa-client-ip',
  MEDIA_STORAGE: 'local', UPLOADS_DIR: uploads, RESEND_API_KEY: '', TELEGRAM_BOT_TOKEN: '',
}
const sql = (q, db = DB) => execFileSync('docker', ['exec', '-i', 'gastronexo-postgres', 'psql', '-U', 'gastronexo', '-d', db, '-v', 'ON_ERROR_STOP=1', '-At', '-c', q], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] }).trim()
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const web = http.createServer((req, res) => {
  if (req.url.startsWith('/api')) {
    // El ingress de prueba traduce una cookie de cada contexto en la IP del cliente.
    // No se inyecta una cabecera en las peticiones del navegador a terceros (p. ej. fuentes).
    const ip = req.headers.cookie?.match(/(?:^|;\s*)qa-client-ip=(192\.0\.2\.\d{1,3})(?:;|$)/)?.[1] ?? '192.0.2.254'
    const headers = { ...req.headers, 'x-qa-client-ip': ip }
    const proxy = http.request({ port: API, path: req.url, method: req.method, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
    proxy.on('error', () => { res.writeHead(502); res.end() })
    return req.pipe(proxy)
  }
  let file = join(dist, new URL(req.url, origin).pathname)
  if (!extname(file) || !existsSync(file)) file = join(dist, 'index.html')
  res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' })
  res.end(readFileSync(file))
}).listen(WEB)

let passed = 0
const failures = []
const check = (name, okay, extra = '') => {
  if (okay) passed++; else failures.push(name)
  console.log(`${okay ? 'OK  ' : 'FAIL'} ${name}${okay ? '' : ` -> ${JSON.stringify(extra)?.slice(0, 500)}`}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const apiErrors = []
// Solo es true mientras una prueba corta la conexion a proposito.
let cuttingConnection = false
let browser, api, log = '', current = null, errorShots = 0
let browserSequence = 0
/** Corre un paso; si falla lo anota y sigue con `fallback` para no tapar los demas. */
async function step(name, work, fallback) {
  apiErrors.length = 0
  try {
    await work()
    check(name, true)
  } catch (error) {
    check(name, false, { error: String(error.message ?? error).split('\n')[0], api: apiErrors.slice(-2) })
    if (current) await current.screenshot({ path: join(scratch, `reg-error-${errorShots++}.png`) }).catch(() => {})
    if (fallback) await fallback()
  }
}
const expectSql = async (query, value) => {
  let got
  for (let i = 0; i < 20; i++) { got = sql(query); if (got === String(value)) return; await sleep(150) }
  throw new Error(`esperaba ${value}, hay ${got}: ${query}`)
}

async function newPage(w, h, mobile, problems) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, locale: 'en-US', timezoneId: 'America/Asuncion',
  })
  await ctx.addCookies([{ name: 'qa-client-ip', value: `192.0.2.${++browserSequence}`, url: origin }])
  const page = await ctx.newPage()
  page.setDefaultTimeout(7000)
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => { if (cuttingConnection && m.text().includes('net::ERR_FAILED')) return; if (m.type() === 'error' && !/Failed to load resource.*(400|401|403|404|409)/.test(m.text())) problems.push(m.text()) })
  page.on('response', async (r) => {
    if (r.status() >= 400 && r.url().includes('/api/') && !/auth\/(me|organizations)$/.test(r.url())) {
      const body = await r.text().catch(() => '')
      apiErrors.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname} ${body.slice(0, 160)}`)
    }
  })
  current = page
  return page
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const nav = (page, name) => page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name }).click()
/** Campo por el comienzo del texto de su etiqueta (los select incluyen sus opciones en el texto). */
const field = (scope, label) => scope.locator('label.field').filter({ hasText: new RegExp(`^\\s*${label}`) }).locator('input, select, textarea').first()
const P = 'clave-original-1'

sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`, 'postgres'); sql(`CREATE DATABASE ${DB}`, 'postgres')
try {
  execFileSync('node', ['dist/db/migrate.js'], { cwd: backend, env })
  api = spawn('node', ['dist/server.js'], { cwd: backend, env, stdio: ['ignore', 'pipe', 'pipe'] })
  api.stdout.on('data', (d) => (log += d)); api.stderr.on('data', (d) => (log += d))
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://localhost:${API}/ready`)).ok) break } catch {} await sleep(250) }
  browser = await chromium.launch()
  const problems = []
  const photo = join(scratch, 'foto-qa.png'), logo = join(scratch, 'logo-qa.png')
  await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#e07a1f' } }).png().toFile(photo)
  await sharp({ create: { width: 400, height: 200, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0.9 } } }).png().toFile(logo)

  // ---------- Consola: negocio nuevo ----------
  console.log('\n--- negocio nuevo, por las pantallas ---')
  const page = await newPage(1440, 900, false, problems)
  const call = (method, path, body) => page.evaluate(async ([m, p, b]) => {
    const r = await fetch(`/api${p}`, { method: m, headers: { 'X-Gastronexo-Client': 'web', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined })
    return { status: r.status, body: await r.json().catch(() => null) }
  }, [method, path, body ?? null])
  const must = async (m, p, b) => { const r = await call(m, p, b); if (r.status >= 300) throw new Error(`${m} ${p}: ${JSON.stringify(r)}`); return r.body }
  const primary = (name) => page.locator('.topbar').getByRole('button', { name }).click()

  await step('crear cuenta y negocio', async () => {
    await page.goto(origin)
    await page.getByRole('button', { name: 'Crear cuenta para tu negocio' }).click()
    await page.getByLabel('Tu nombre').fill('Diana Dueña')
    await page.getByLabel('Email').fill('duena@qa.test')
    await page.getByLabel(/^Contraseña/).fill(P)
    await page.getByLabel('Nombre del negocio').fill('Cocina QA')
    await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click()
    await page.getByRole('button', { name: 'Cerrar sesión' }).waitFor()
  })
  await step('las 12 pantallas abren con el negocio vacio', async () => {
    for (const name of ['Dashboard', 'Productos', 'Tipos de corte', 'Clientes', 'Pedidos', 'Compras', 'Producción', 'Mermas', 'Ventas', 'Stock', 'Tienda online', 'Miembros']) {
      await nav(page, name)
      await page.locator('main h1').waitFor()
      await page.waitForLoadState('networkidle')
    }
    if (apiErrors.length) throw new Error('errores de la API')
  })
  await step('sesion: cookie HttpOnly, sin token en el navegador', async () => {
    const cookie = (await page.context().cookies()).find((c) => c.name === 'gx_session')
    const exposed = await page.evaluate(() => document.cookie + JSON.stringify(localStorage))
    if (!cookie?.httpOnly || cookie.sameSite !== 'Lax' || /eyJ|gx_session/.test(exposed)) throw new Error(JSON.stringify({ cookie: { ...cookie, value: '' }, exposed }))
  })
  await step('escritura sin el header de la consola -> 403', async () => {
    const status = await page.evaluate(() => fetch('/api/warehouses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"X"}' }).then((r) => r.status))
    if (status !== 403) throw new Error(String(status))
  })

  await step('deposito', async () => {
    await nav(page, 'Stock')
    const form = page.locator('.stock-warehouses__create')
    await field(form, 'Nuevo depósito').fill('Central')
    await form.getByRole('button').click()
    await expectSql(`SELECT count(*) FROM warehouses WHERE name='Central'`, 1)
  }, () => must('POST', '/warehouses', { name: 'Central' }))

  await step('tipo de corte sin descripcion', async () => {
    await nav(page, 'Tipos de corte')
    await primary('Nuevo tipo')
    const form = page.locator('.cut-types-form')
    await field(form, 'Nombre').fill('Cubos')
    await form.locator('button[type=submit]').click()
    await expectSql(`SELECT count(*) FROM cut_types WHERE name='Cubos'`, 1)
  }, () => must('POST', '/cut-types', { name: 'Cubos' }))

  await step('categoria', async () => {
    await nav(page, 'Productos')
    const form = page.locator('.products-categories__create')
    await field(form, 'Nueva categoría').fill('Verduras')
    await form.getByRole('button').click()
    await expectSql(`SELECT count(*) FROM product_categories WHERE name='Verduras'`, 1)
  })

  async function createProduct({ name, unit, type, cost, price, image }) {
    await nav(page, 'Productos')
    await primary('Nuevo producto')
    const form = page.locator('form.products-form').first()
    await field(form, 'Nombre').fill(name)
    await field(form, 'Unidad').selectOption(unit)
    await field(form, 'Tipo de producto').selectOption(type)
    await field(form, 'Costo').fill(String(cost))
    if (price) {
      await form.getByText('Vendible', { exact: true }).click()
      await form.getByText('Visible en catálogo').click()
      await field(form, 'Precio de venta').fill(String(price))
    }
    if (image) await form.getByLabel('Elegir foto del producto').setInputFiles(image)
    await form.locator('button[type=submit]').click()
    await expectSql(`SELECT count(*) FROM products WHERE name='${name}'`, 1)
  }
  const fallbackProduct = (name, unit, productType, cost, salePrice) => () => must('POST', '/products', { name, unit, productType, cost, isSellable: Boolean(salePrice), isCatalogVisible: Boolean(salePrice), salePrice: salePrice ?? null })
  await step('materia prima sin opcionales', () => createProduct({ name: 'Papa', unit: 'kg', type: 'raw_material', cost: 1000 }), fallbackProduct('Papa', 'kg', 'raw_material', 1000))
  await step('producto para vender, con foto', async () => {
    await createProduct({ name: 'Papa pelada', unit: 'kg', type: 'finished_product', cost: 0, price: 20000, image: photo })
    await expectSql(`SELECT image_url LIKE '/api/uploads/%' FROM products WHERE name='Papa pelada'`, 't')
  }, async () => { if (sql(`SELECT count(*) FROM products WHERE name='Papa pelada'`) === '0') await fallbackProduct('Papa pelada', 'kg', 'finished_product', 0, 20000)() })
  await step('la foto se puede ver', async () => {
    const url = sql(`SELECT image_url FROM products WHERE name='Papa pelada'`)
    const got = await page.evaluate((u) => fetch(u).then((r) => [r.status, r.headers.get('content-type')]), url)
    if (got[0] !== 200 || !got[1].startsWith('image/')) throw new Error(JSON.stringify(got))
  })
  await step('un nombre repetido avisa', async () => {
    const r = await call('POST', '/products', { name: ' papa ', unit: 'kg', productType: 'raw_material', cost: 1 })
    if (r.status !== 409) throw new Error(JSON.stringify(r))
  })

  await step('proveedor con los opcionales vacios', async () => {
    await nav(page, 'Compras')
    await page.getByRole('button', { name: 'Nuevo proveedor' }).click()
    const form = page.locator('.supplier-form')
    await field(form, 'Nombre').fill('Huerta QA')
    await form.getByRole('button', { name: 'Guardar proveedor' }).click()
    await expectSql(`SELECT count(*) FROM suppliers WHERE name='Huerta QA'`, 1)
  }, () => must('POST', '/suppliers', { name: 'Huerta QA' }))

  const id = (table, name) => sql(`SELECT id FROM ${table} WHERE name='${name}'`)
  await step('compra sin notas: suma stock y costo', async () => {
    await page.reload()
    await page.getByRole('button', { name: 'Cerrar sesión' }).waitFor()
    await nav(page, 'Compras')
    await page.waitForLoadState('networkidle')
    await primary('Registrar compra')
    const form = page.locator('.purchase-form')
    await field(form, 'Factura').fill('F-001')
    if (!(await field(form, 'Método de pago').inputValue())) await field(form, 'Método de pago').fill('Efectivo')
    await field(form, 'Materia prima').selectOption({ label: 'Papa' })
    await field(form, 'Cantidad').fill('40')
    await field(form, 'Costo unitario').fill('3000')
    await form.locator('button[type=submit]').click()
    await expectSql(`SELECT count(*) FROM purchase_orders`, 1)
    await expectSql(`SELECT quantity::int FROM inventory_balances b JOIN products p ON p.id=b.product_id WHERE p.name='Papa'`, 40)
    await expectSql(`SELECT cost::int FROM products WHERE name='Papa'`, 3000)
  }, () => must('POST', '/purchases', { supplierId: id('suppliers', 'Huerta QA'), warehouseId: id('warehouses', 'Central'), invoiceNumber: 'F-001', purchaseDate: '2026-12-01', paymentMethod: 'Efectivo', items: [{ productId: id('products', 'Papa'), quantity: 40, unitCost: 3000 }] }))

  await step('receta sin notas (10 kg de papa rinden 8)', async () => {
    await nav(page, 'Producción')
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: 'Nueva receta' }).click()
    const form = page.locator('.recipe-form')
    const selects = form.locator('select'), numbers = form.locator('input[type=number]')
    await selects.first().selectOption({ label: 'Papa pelada' }).catch(() => {})
    await numbers.first().fill('8')
    if ((await selects.count()) < 2) await form.getByRole('button', { name: /Agregar/ }).click()
    await selects.nth(1).selectOption(id('products', 'Papa'))
    await numbers.nth(1).fill('10')
    await form.locator('button[type=submit]').click()
    await expectSql(`SELECT count(*) FROM recipes`, 1)
  }, () => must('POST', '/recipes', { productId: id('products', 'Papa pelada'), yieldQuantity: 8, items: [{ productId: id('products', 'Papa'), quantity: 10 }] }))

  await step('produccion sin notas: descuenta, suma y costea', async () => {
    await page.reload()
    await page.getByRole('button', { name: 'Cerrar sesión' }).waitFor()
    await nav(page, 'Producción')
    await page.waitForLoadState('networkidle')
    await primary('Nueva producción')
    const form = page.locator('.production-form:not(.recipe-form)')
    await field(form, 'Cantidad a producir').fill('16')
    await form.getByText('Alcanza').waitFor()
    await form.locator('button[type=submit]').click()
    await expectSql(`SELECT count(*) FROM production_runs`, 1)
    await expectSql(`SELECT string_agg(p.name || '=' || b.quantity::int, ',' ORDER BY p.name) FROM inventory_balances b JOIN products p ON p.id=b.product_id`, 'Papa=20,Papa pelada=16')
    await expectSql(`SELECT cost::int FROM products WHERE name='Papa pelada'`, 3750)
  }, () => must('POST', '/production-runs', { productId: id('products', 'Papa pelada'), warehouseId: id('warehouses', 'Central'), quantity: 16 }))

  await step('merma sin notas, con coma decimal', async () => {
    await nav(page, 'Mermas')
    await page.waitForLoadState('networkidle')
    await primary('Registrar merma')
    const form = page.locator('.waste-form')
    await field(form, 'Producto').selectOption(id('products', 'Papa'))
    await field(form, 'Cantidad').fill('1,5')
    await form.locator('button[type=submit]').click()
    await expectSql(`SELECT string_agg(quantity::float::text, ',') FROM waste_records`, '1.5')
  }, () => must('POST', '/waste', { warehouseId: id('warehouses', 'Central'), productId: id('products', 'Papa'), quantity: 1.5, reason: 'expired' }))

  await step('ajuste de stock', async () => {
    await nav(page, 'Stock')
    await page.waitForLoadState('networkidle')
    await primary('Ajustar stock')
    const form = page.locator('.stock-adjustment-form')
    await field(form, 'Producto').selectOption(id('products', 'Papa'))
    await field(form, 'Nueva cantidad').fill('18')
    await field(form, 'Motivo').fill('Conteo')
    await form.locator('button[type=submit]').click()
    await expectSql(`SELECT quantity::int FROM inventory_balances b JOIN products p ON p.id=b.product_id WHERE p.name='Papa'`, 18)
  })

  await step('zona de envio', async () => {
    await nav(page, 'Tienda online')
    const form = page.locator('.storefront-zone-form')
    await field(form, 'Nueva zona').fill('Centro')
    await form.locator('input').nth(1).fill('15000')
    await form.getByRole('button', { name: 'Agregar zona' }).click()
    await expectSql(`SELECT count(*) FROM delivery_zones WHERE name='Centro' AND fee=15000`, 1)
  }, () => must('POST', '/storefront/zones', { name: 'Centro', fee: 15000 }))
  await step('publicar la tienda con los opcionales vacios', async () => {
    const form = page.locator('.storefront-settings-form')
    await form.getByLabel('Tienda publicada').check()
    await form.locator('button[type=submit]').click()
    await expectSql('SELECT is_enabled FROM storefront_settings', 't')
  }, () => must('PUT', '/storefront/settings', { isEnabled: true, minOrderAmount: 0, allowsPickup: true, allowsDelivery: true, paymentMethods: ['cash'] }))
  await step('subir el logo', async () => {
    await page.getByLabel('Elegir logo').setInputFiles(logo)
    await expectSql(`SELECT logo_url IS NOT NULL FROM storefront_settings`, 't')
  })

  // ---------- Tienda ----------
  const stock = () => sql(`SELECT b.quantity::float || '/' || b.reserved_quantity::float FROM inventory_balances b JOIN products p ON p.id=b.product_id WHERE p.name='Papa pelada'`)
  const numbers = []
  await nav(page, 'Pedidos')
  await page.waitForLoadState('networkidle')
  for (const [w, h, mobile] of [[390, 844, true], [1440, 900, false]]) {
    console.log(`\n--- tienda a ${w}px (${mobile ? 'envio' : 'retiro'}) ---`)
    const shop = await newPage(w, h, mobile, problems)
    const wide = []
    const look = async (name) => { await shop.waitForTimeout(250); wide.push(await overflow(shop)); await shop.screenshot({ path: join(shots, `tienda-${w}-${name}.png`) }) }
    await step('comprar sin los datos opcionales', async () => {
      await shop.goto(`${origin}/tienda/cocina-qa`)
      const card = shop.locator('.sf-product').filter({ hasText: 'Papa pelada' })
      await card.getByRole('button', { name: 'Agregar', exact: true }).click()
      const loaded = await card.locator('img').evaluate((img) => img.decode().then(() => img.naturalWidth > 0))
      if (!loaded) throw new Error('la foto no carga')
      await look('1-catalogo')
      if (mobile) await shop.locator('.sf-mobile-cart').click()
      await look('2-carrito')
      await shop.getByRole('button', { name: 'Finalizar pedido' }).click()
      const next = shop.getByRole('button', { name: 'Continuar' })
      await next.click()
      await shop.getByText('Escribí tu nombre.').waitFor()
      await shop.getByLabel('Nombre y apellido').fill(mobile ? 'Clara Celular' : 'Esteban Escritorio')
      await shop.getByLabel(/Teléfono o WhatsApp/).fill(mobile ? '0981 111 222' : '0982 333 444')
      await next.click()
      if (mobile) {
        await shop.getByText('Envío a domicilio').click()
        await shop.locator('select').selectOption({ index: 1 })
        await shop.getByLabel('Dirección').fill('Av. España 1234')
      } else {
        await shop.getByText('Retiro en el local', { exact: true }).click()
      }
      await look('3-entrega')
      await next.click()
      await next.click()
      await look('4-revisar')
      await shop.getByRole('button', { name: /^Enviar pedido de/ }).click()
      await shop.getByRole('heading', { name: 'Recibimos tu pedido' }).waitFor()
      const text = await shop.locator('body').innerText()
      numbers.push(text.match(/PED-\d+/)[0])
      await look('5-confirmacion')
      await shop.reload()
      await shop.getByRole('heading', { name: 'Recibimos tu pedido' }).waitFor()
    })
    check('sin scroll horizontal', wide.length === 5 && wide.every((v) => v <= 0), wide)
    if (!mobile) {
      await step('una tienda que no existe da un aviso claro', async () => {
        await shop.goto(`${origin}/tienda/no-existe`)
        await shop.getByText('Esta tienda no está disponible').waitFor()
      })
    }
    await shop.context().close()
  }
  current = page
  await step('importes: envio 10.000 + 15.000, retiro 10.000', () => expectSql(`SELECT string_agg(fulfillment_type || '=' || total::int, ',' ORDER BY order_number) FROM orders WHERE channel='storefront'`, 'delivery=25000,pickup=10000'))

  // ---------- Pedidos ----------
  console.log('\n--- consola: del aviso a la venta ---')
  await step('el aviso de pedido nuevo llega solo', async () => { await page.locator('.order-toast').waitFor({ timeout: 45000 }); await page.getByRole('button', { name: 'Cerrar aviso' }).click() })
  const before = stock()
  const card = (number) => page.locator('.order-card').filter({ hasText: number })
  await step('de Nuevo a Entregado desde la tarjeta', async () => {
    const number = numbers[0]
    await card(number).waitFor()
    await card(number).getByRole('button', { name: 'Confirmar' }).click()
    await expectSql(`SELECT status FROM orders WHERE order_number='${number}'`, 'confirmed')
    if (stock() !== '16/0.5') throw new Error(`reserva: ${before} -> ${stock()}`)
    for (const [action, status] of [['Empezar preparación', 'preparing'], ['Marcar listo', 'ready'], ['Entregado', 'delivered']]) {
      await card(number).getByRole('button', { name: action }).click()
      await expectSql(`SELECT status FROM orders WHERE order_number='${number}'`, status)
    }
    if (stock() !== '15.5/0') throw new Error(`entrega: ${stock()}`)
  })
  await step('confirmar y cancelar con motivo libera el stock', async () => {
    const number = numbers[1]
    await card(number).getByRole('button', { name: 'Confirmar' }).click()
    await expectSql(`SELECT status FROM orders WHERE order_number='${number}'`, 'confirmed')
    await card(number).getByRole('button', { name: /^Abrir/ }).click()
    await page.getByRole('button', { name: 'Cancelar pedido' }).click()
    await page.getByText('Sin stock', { exact: true }).click()
    await page.getByRole('button', { name: 'Sí, cancelar pedido' }).click()
    await expectSql(`SELECT status FROM orders WHERE order_number='${number}'`, 'cancelled')
    await expectSql(`SELECT note FROM order_status_history WHERE to_status='cancelled'`, 'Sin stock')
    if (stock() !== '15.5/0') throw new Error(stock())
  })
  await step('la tarjeta cambia de columna y queda en Cerrados', () => page.locator('.orders-column--closed').getByText(numbers[0]).waitFor())
  await step('la venta aparece en Ventas', async () => {
    await nav(page, 'Ventas')
    await page.getByRole('cell', { name: numbers[0] }).waitFor()
    if (await page.getByRole('cell', { name: numbers[1] }).count()) throw new Error('el cancelado figura como venta')
  })
  await step('anular la produccion sin stock suficiente se rechaza', async () => {
    const run = sql('SELECT id FROM production_runs')
    const r = await call('POST', `/production-runs/${run}/void`, {})
    if (r.status !== 409) throw new Error(JSON.stringify(r))
  })

  // ---------- Permisos ----------
  console.log('\n--- permisos ---')
  const invitation = await must('POST', '/organization/invitations', { email: 'mira@qa.test', role: 'viewer' })
  const viewer = await newPage(1440, 900, false, problems)
  await step('solo lectura: no ve Miembros ni puede crear', async () => {
    await viewer.goto(invitation.url)
    await viewer.getByLabel('Tu nombre').fill('Mirta Mira')
    await viewer.getByLabel(/^Contraseña/).fill(P)
    await viewer.getByLabel('Repetí la contraseña').fill(P)
    await viewer.getByRole('button', { name: 'Crear cuenta y entrar' }).click()
    await viewer.getByRole('button', { name: 'Cerrar sesión' }).waitFor()
    if (await viewer.getByRole('button', { name: 'Miembros' }).count()) throw new Error('ve Miembros')
    await nav(viewer, 'Pedidos')
    if (!(await viewer.locator('.topbar').getByRole('button', { name: 'Nuevo pedido' }).isDisabled())) throw new Error('puede crear pedidos')
    const statuses = await viewer.evaluate(async () => {
      const post = (path, body) => fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gastronexo-Client': 'web' }, body: JSON.stringify(body) }).then((r) => r.status)
      return Promise.all(['/customers', '/products', '/orders', '/purchases', '/suppliers', '/waste', '/warehouses', '/recipes', '/production-runs', '/inventory/adjustments', '/storefront/zones', '/organization/invitations'].map((path) => post(path, { name: 'X' })))
    })
    if (!statuses.every((s) => s === 403)) throw new Error(JSON.stringify(statuses))
  })
  await step('cerrar sesion borra la cookie', async () => {
    await viewer.getByRole('button', { name: 'Cerrar sesión' }).click()
    await viewer.getByRole('button', { name: 'Ingresar', exact: true }).waitFor()
    await sleep(300)
    if ((await viewer.context().cookies()).some((c) => c.name === 'gx_session')) throw new Error('sigue la cookie')
    await viewer.reload()
    await viewer.getByRole('button', { name: 'Ingresar', exact: true }).waitFor()
  })
  await viewer.context().close()

  // ---------- Recorrido ----------
  console.log('\n--- las 12 pantallas con datos, en 3 anchos y 2 temas ---')
  const state = await page.context().storageState()
  for (const [w, h] of [[1440, 900], [1024, 768], [390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w === 390, hasTouch: w === 390, locale: 'en-US', timezoneId: 'America/Asuncion', storageState: state })
    const view = await ctx.newPage()
    view.setDefaultTimeout(7000)
    view.on('pageerror', (e) => problems.push(e.message))
    current = view
    await step(`${w}px: un h1, seccion marcada y sin scroll horizontal`, async () => {
      await view.goto(origin)
      await view.getByRole('button', { name: 'Cerrar sesión' }).waitFor()
      const bad = []
      for (const theme of ['claro', 'oscuro']) {
        if (theme === 'oscuro') await view.getByRole('button', { name: 'Activar modo oscuro' }).click()
        for (const name of ['Dashboard', 'Productos', 'Tipos de corte', 'Clientes', 'Pedidos', 'Compras', 'Producción', 'Mermas', 'Ventas', 'Stock', 'Tienda online', 'Miembros']) {
          await nav(view, name)
          await view.locator('main h1').waitFor()
          await view.waitForLoadState('networkidle')
          const r = await view.evaluate(() => ({ h1: document.querySelectorAll('h1').length, active: document.querySelector('.nav [aria-current=page]')?.textContent?.trim() ?? '', over: document.documentElement.scrollWidth - document.documentElement.clientWidth }))
          if (r.h1 !== 1 || !r.active.startsWith(name) || r.over > 0) bad.push({ theme, name, ...r })
          if (theme === 'claro' && w !== 1024) await view.screenshot({ path: join(shots, `${w}-${name.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(/ /g, '-')}.png`) })
        }
      }
      if (bad.length) throw new Error(JSON.stringify(bad))
      for (const name of ['Dashboard', 'Miembros']) {
        await nav(view, name)
        await view.locator('main h1').waitFor()
        const texts = await view.locator('.topbar__actions').innerText()
        if (/Próximamente|Ver reporte|Gestionar accesos/.test(texts)) throw new Error(`${name}: ${texts}`)
      }
    })
    if (w === 1440) {
      await step('validacion del navegador en español', async () => {
        await nav(view, 'Productos')
        await view.locator('.topbar').getByRole('button', { name: 'Nuevo producto' }).click()
        const input = field(view.locator('form.products-form').first(), 'Nombre')
        await view.locator('form.products-form').first().locator('button[type=submit]').click()
        const message = await input.evaluate((el) => el.validationMessage)
        if (message !== 'Completá este campo.') throw new Error(message)
      })
    }
    await ctx.close()
  }

  // ---------- Tienda: se pierde la respuesta ----------
  console.log('\n--- tienda: compra guardada con la respuesta perdida ---')
  for (const [w, h, mobile, scenario] of [
    [390, 844, true, 'misma pantalla'],
    [1440, 900, false, 'recarga'],
    [390, 844, true, 'volver al catálogo y cambiar el carrito'],
    [1440, 900, false, 'recarga y cambio de dirección'],
  ]) {
    const shop = await newPage(w, h, mobile, problems)
    await step(`${w}px: respuesta perdida, ${scenario}, no duplica`, async () => {
      const count = () => Number(sql("SELECT count(*) FROM orders WHERE channel='storefront'"))
      const before = count()
      await shop.goto(`${origin}/tienda/cocina-qa`)
      await shop.locator('.sf-product').filter({ hasText: 'Papa pelada' }).getByRole('button', { name: 'Agregar', exact: true }).click()
      if (mobile) await shop.locator('.sf-mobile-cart').click()
      await shop.getByRole('button', { name: 'Finalizar pedido' }).click()
      const next = shop.getByRole('button', { name: 'Continuar' })
      const advance = async (address) => {
        await shop.getByLabel('Nombre y apellido').fill('Rita Reintento')
        await shop.getByLabel(/Teléfono o WhatsApp/).fill(mobile ? '0983 555 666' : '0984 777 888')
        await next.click()
        await shop.getByText('Envío a domicilio').click()
        await shop.locator('select').selectOption({ index: 1 })
        await shop.getByLabel('Dirección').fill(address)
        await next.click()
        await next.click()
      }
      await advance('Calle Vieja 100')
      const lose = async (route) => { if (route.request().method() !== 'POST') return route.continue(); await route.fetch(); await route.abort() }
      await shop.route('**/api/public/*/orders', lose)
      const send = shop.getByRole('button', { name: /^Enviar pedido de/ })
      cuttingConnection = true
      try {
        await send.click()
        await shop.getByText('No pudimos conectarnos').waitFor()
      } finally {
        cuttingConnection = false
      }
      await shop.unroute('**/api/public/*/orders', lose)
      if (count() !== before + 1) throw new Error('el primer intento no se guardo')
      if (scenario.startsWith('recarga')) {
        await shop.reload()
        await advance(scenario === 'recarga' ? 'Calle Vieja 100' : 'Calle Nueva 200')
      } else if (scenario.startsWith('volver')) {
        await shop.locator('.sf-brand').click()
        await shop.locator('.sf-product').filter({ hasText: 'Papa pelada' }).getByRole('button', { name: 'Agregar', exact: true }).click()
        if (mobile) await shop.locator('.sf-mobile-cart').click()
        await shop.getByRole('button', { name: 'Finalizar pedido' }).click()
        await advance('Calle Vieja 100')
      } else {
        await shop.getByRole('button', { name: /^Volver a/ }).click()
        await shop.getByRole('button', { name: /^Volver a/ }).click()
        await shop.getByLabel('Dirección').fill('Calle Nueva 200')
        await next.click()
        await next.click()
      }
      await send.click()
      if (scenario !== 'recarga') {
        await shop.getByText('ya se había guardado, sin tus últimos cambios').waitFor()
        if ((await overflow(shop)) > 0) throw new Error('scroll horizontal')
        await shop.getByRole('button', { name: 'Ver el pedido guardado' }).click()
      }
      await shop.getByRole('heading', { name: 'Recibimos tu pedido' }).waitFor()
      const text = await shop.locator('body').innerText()
      if (!text.includes('Calle Vieja 100') || text.includes('Calle Nueva 200')) throw new Error('no muestra lo guardado')
      if (count() !== before + 1) throw new Error(`se duplico: ${before} -> ${count()}`)
      if (await shop.evaluate(() => localStorage.getItem('gastronexo:tienda:cocina-qa:intento'))) throw new Error('no se libero la clave al confirmar')
      if (scenario === 'recarga') {
        // Un segundo pedido genuino, aun con los mismos datos, debe poder crearse.
        await shop.locator('.sf-brand').click()
        await shop.locator('.sf-product').filter({ hasText: 'Papa pelada' }).getByRole('button', { name: 'Agregar', exact: true }).click()
        await shop.getByRole('button', { name: 'Finalizar pedido' }).click()
        await advance('Calle Vieja 100')
        await send.click()
        await shop.getByRole('heading', { name: 'Recibimos tu pedido' }).waitFor()
        if (count() !== before + 2) throw new Error('el segundo pedido legítimo no se creó')
      }
    })
    await shop.context().close()
  }
  current = page

  // ---------- Cierre ----------
  console.log('\n--- cierre ---')
  check('total = productos + envio en todos los pedidos', sql('SELECT count(*) FROM orders WHERE total <> subtotal + delivery_fee') === '0')
  const consistency = execFileSync('node', ['scripts/check-consistency.mjs'], { cwd: backend, env, encoding: 'utf8' })
  check('consistencia de stock y numeracion', consistency.includes('Consistencia: OK'), consistency.slice(-400))
  check('sin errores en la consola del navegador', problems.length === 0, problems.slice(0, 5))
  check('sin errores 500 en la API', !log.includes('"statusCode":500') && !log.includes('"level":50'), log.split('\n').filter((l) => l.includes('"level":50')).slice(0, 2))
} catch (error) {
  failures.push(`corte: ${error.message}`)
  console.error('ERROR', error)
  if (current) await current.screenshot({ path: join(scratch, 'reg-corte.png') }).catch(() => {})
} finally {
  await browser?.close(); api?.kill(); web.close(); await sleep(300)
  sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`, 'postgres')
  rmSync(uploads, { recursive: true, force: true })
}
console.log(`\n${passed} OK, ${failures.length} FAIL`)
for (const name of failures) console.log(`  - ${name}`)
process.exit(failures.length ? 1 : 0)
