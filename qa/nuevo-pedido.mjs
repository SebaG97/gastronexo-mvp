// Mision 9.3: API + navegador contra una base descartable.
import http from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'

const [root, playwrightPath, dist, scratch] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(playwrightPath)
const backend = join(root, 'backend'), shots = join(scratch, 'capturas', 'nuevo-pedido')
mkdirSync(shots, { recursive: true })

const DB = 'gastronexo_qa93', API = 3196, WEB = 5196, origin = `http://localhost:${WEB}`
const env = {
  ...process.env, NODE_ENV: 'development', PORT: String(API),
  DATABASE_URL: `postgresql://gastronexo:gastronexo-dev@localhost:5432/${DB}`,
  JWT_SECRET: 'qa93-Zk3v9QpLx7Rt2Wm8Yb4Nc6Hd1Jf5Gs0', JWT_EXPIRES_IN: '8h', FRONTEND_ORIGIN: origin,
  NOTIFICATIONS_WORKER_ENABLED: 'false', AUTH_REGISTER_MAX_PER_HOUR: '100', AUTH_LOGIN_MAX_ATTEMPTS: '100',
}
const sql = (q, db = DB) => execFileSync('docker', ['exec', '-i', 'gastronexo-postgres', 'psql', '-U', 'gastronexo', '-d', db, '-v', 'ON_ERROR_STOP=1', '-At', '-c', q], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] }).trim()
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const web = http.createServer((req, res) => {
  if (req.url.startsWith('/api')) {
    const proxy = http.request({ port: API, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
    proxy.on('error', () => { res.writeHead(502); res.end() })
    return req.pipe(proxy)
  }
  let file = join(dist, new URL(req.url, origin).pathname)
  if (!extname(file) || !existsSync(file)) file = join(dist, 'index.html')
  res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' })
  res.end(readFileSync(file))
}).listen(WEB)

let passed = 0, failed = 0
const check = (name, okay, extra = '') => { okay ? passed++ : failed++; console.log(`${okay ? 'OK  ' : 'FAIL'} ${name}${okay ? '' : ` -> ${JSON.stringify(extra)?.slice(0, 600)}`}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function call(method, path, body, token) {
  const res = await fetch(`http://localhost:${API}/api${path}`, {
    method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
const P = 'clave-original-1'

/** Negocio con clientes, productos (uno con cortes), zonas, deposito y stock. */
async function seed(slug) {
  const { token, organization } = (await call('POST', '/auth/register', { fullName: 'Diana', email: `${slug}@qa.test`, password: P, organizationName: `Cocina ${slug}`, organizationSlug: slug })).body
  const must = async (m, p, b) => { const r = await call(m, p, b, token); if (r.status >= 300) throw new Error(`${m} ${p}: ${JSON.stringify(r)}`); return r.body }
  const product = async (name, unit, salePrice) => (await must('POST', '/products', { name, unit, productType: 'finished_product', cost: 1000, isSellable: true, isCatalogVisible: true, salePrice })).product
  const zanahoria = await product('Zanahoria', 'kg', 10000)
  const combo = await product('Combo familiar', 'unit', 25000)
  const zeta = await product('Zucchini al final', 'kg', 8000)
  sql(`INSERT INTO products (organization_id, name, unit, product_type, is_sellable, sale_price) SELECT '${organization.id}', 'Prod ' || lpad(n::text, 3, '0'), 'unit', 'finished_product', true, 1000 FROM generate_series(1, 120) n`)
  sql(`INSERT INTO products (organization_id, name, unit, product_type, is_sellable) VALUES ('${organization.id}', 'Zanahoria cruda insumo', 'kg', 'raw_material', false)`)
  sql(`INSERT INTO customers (organization_id, name) SELECT '${organization.id}', 'Cliente ' || lpad(n::text, 3, '0') FROM generate_series(1, 120) n`)
  const zoila = (await must('POST', '/customers', { name: 'Zoila Última', phone: '+595 981-123456', businessName: null, documentNumber: null, email: null, notes: null })).customer
  const cuts = []
  for (const [name, priceModifier, isDefault] of [['Cubos', 0, true], ['Rodajas', 2000, false]]) {
    const cut = (await must('POST', '/cut-types', { name })).cutType
    await must('POST', `/products/${zanahoria.id}/cut-options`, { cutTypeId: cut.id, isDefault, priceModifier })
    cuts.push(cut)
  }
  const centro = (await must('POST', '/storefront/zones', { name: 'Centro', fee: 15000 })).zones.find((z) => z.name === 'Centro')
  const lejos = (await must('POST', '/storefront/zones', { name: 'Lejos', fee: 30000 })).zones.find((z) => z.name === 'Lejos')
  return { token, organization, must, zanahoria, combo, zeta, zoila, cuts, centro, lejos }
}

sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`, 'postgres'); sql(`CREATE DATABASE ${DB}`, 'postgres')
let api, browser
try {
  execFileSync('node', ['dist/db/migrate.js'], { cwd: backend, env })
  api = spawn('node', ['dist/server.js'], { cwd: backend, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  api.stdout.on('data', (d) => (log += d)); api.stderr.on('data', (d) => (log += d))
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://localhost:${API}/ready`)).ok) break } catch {} await sleep(250) }

  console.log('--- API ---')
  const a = await seed('api-a'), b = await seed('api-b')
  check('cliente con campos null -> 201', Boolean(a.zoila?.id))
  const find = async (q) => (await call('GET', `/customers?q=${encodeURIComponent(q)}`, null, a.token)).body.customers.map((c) => c.name)
  for (const q of ['0981 123', '0981123456', '+595 981', '981-123', '123456']) check(`buscar telefono "${q}"`, JSON.stringify(await find(q)) === '["Zoila Última"]', await find(q))
  check('buscar por nombre sigue igual', (await find('Cliente 07')).length === 10, await find('Cliente 07'))
  check('"00" no busca por telefono', !(await find('00')).includes('Zoila Última'))
  let r = await call('GET', '/products?q=zanahoria&sellable=true', null, a.token)
  check('sellable=true excluye insumos', r.body.products.length === 1 && r.body.pagination.total === 1, r)
  check('sin el filtro vienen los dos', (await call('GET', '/products?q=zanahoria', null, a.token)).body.products.length === 2)

  const items = [{ productId: a.combo.id, quantity: 2 }]
  const order = (extra, t = a) => call('POST', '/orders', { customerId: t.zoila.id, items: [{ productId: t.combo.id, quantity: 2 }], ...extra }, t.token)
  const patch = (id, body) => call('PATCH', `/orders/${id}`, body, a.token)
  const totals = (o) => [Number(o.subtotal), Number(o.deliveryFee), Number(o.total)].join('/')
  r = await order({})
  check('sin entrega ni pago (compatibilidad)', r.status === 201 && r.body.order.fulfillmentType === null && totals(r.body.order) === '50000/0/50000', r)
  r = await order({ fulfillment: { type: 'pickup', deliveryZoneId: a.centro.id, address: 'se ignora' }, paymentMethod: 'cash' })
  check('retiro: ignora zona y direccion', totals(r.body.order) === '50000/0/50000' && r.body.order.deliveryAddress === null && r.body.order.deliveryZoneId === null && r.body.order.paymentMethod === 'cash', r)
  check('envio sin direccion -> 400', (await order({ fulfillment: { type: 'delivery', deliveryZoneId: a.centro.id } })).status === 400)
  check('zona de otro negocio -> 400', (await order({ fulfillment: { type: 'delivery', deliveryZoneId: b.centro.id, address: 'Calle 123' } })).status === 400)
  check('pago desconocido -> 400', (await order({ paymentMethod: 'bitcoin' })).status === 400)
  check('los rechazados no gastan numero', sql(`SELECT last_number FROM order_number_sequences WHERE organization_id='${a.organization.id}'`) === '2')
  r = await order({ fulfillment: { type: 'delivery', address: 'Calle 123' } })
  check('envio sin zona: sin costo', totals(r.body.order) === '50000/0/50000' && r.body.order.deliveryAddress === 'Calle 123', r)
  const delivery = { type: 'delivery', deliveryZoneId: a.centro.id, address: 'Calle 123', deliveryFee: 1 }
  r = await order({ fulfillment: delivery, paymentMethod: 'transfer' })
  const id = r.body.order.id
  check('envio: el costo sale de la zona', totals(r.body.order) === '50000/15000/65000' && r.body.order.deliveryZoneName === 'Centro', r)

  sql(`UPDATE delivery_zones SET fee = 99000 WHERE id='${a.centro.id}'`)
  sql(`UPDATE products SET sale_price = 40000 WHERE id='${a.combo.id}'`)
  r = await patch(id, { notes: 'Tocar timbre' })
  check('editar la nota no cambia precios ni envio', totals(r.body.order) === '50000/15000/65000', r)
  r = await patch(id, { fulfillment: { ...delivery, address: 'Otra calle 456' } })
  check('corregir direccion mantiene el costo acordado', totals(r.body.order) === '50000/15000/65000' && r.body.order.deliveryAddress === 'Otra calle 456', r)
  r = await patch(id, { items: [{ productId: a.combo.id, quantity: 1 }] })
  check('cambiar items recalcula y conserva el envio', totals(r.body.order) === '40000/15000/55000', r)
  r = await patch(id, { items, fulfillment: { ...delivery, deliveryZoneId: a.lejos.id } })
  check('cambiar items y zona a la vez', totals(r.body.order) === '80000/30000/110000' && r.body.order.deliveryZoneName === 'Lejos', r)
  sql(`UPDATE delivery_zones SET is_active = false WHERE id='${a.lejos.id}'`)
  r = await patch(id, { fulfillment: { ...delivery, deliveryZoneId: a.lejos.id, reference: 'Porton' } })
  check('zona inactiva que ya tenia: se conserva', totals(r.body.order) === '80000/30000/110000' && r.body.order.deliveryReference === 'Porton', r)
  check('zona inactiva nueva -> 400', (await order({ fulfillment: { ...delivery, deliveryZoneId: a.lejos.id } })).status === 400)
  r = await patch(id, { fulfillment: { type: 'pickup' } })
  check('pasar a retiro quita envio y direccion', totals(r.body.order) === '80000/0/80000' && r.body.order.deliveryAddress === null && r.body.order.deliveryZoneId === null, r)
  r = await patch(id, { fulfillment: null, paymentMethod: null })
  check('volver a "a coordinar"', r.body.order.fulfillmentType === null && r.body.order.paymentMethod === null, r)
  sql(`UPDATE orders SET payment_method='cash', cash_change_for=100000 WHERE id='${id}'`)
  r = await patch(id, { paymentMethod: 'cash' })
  check('efectivo conserva "paga con"', Number(r.body.order.cashChangeFor) === 100000, r)
  r = await patch(id, { paymentMethod: 'transfer' })
  check('otro pago borra "paga con"', r.body.order.cashChangeFor === null, r)
  check('total = productos + envio en toda la base', sql('SELECT count(*) FROM orders WHERE total <> subtotal + delivery_fee') === '0')

  browser = await chromium.launch()
  for (const [w, h, mobile] of [[1440, 900, false], [390, 844, true]]) {
    console.log(`\n--- ${w}px ---`)
    const t = await seed(`ui-${w}`)
    const problems = []
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, timezoneId: 'America/Asuncion' })
    const page = await ctx.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => problems.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource.*(401|409|ERR_FAILED)/.test(m.text())) problems.push(m.text()) })
    const bodies = []
    page.on('request', (q) => { if (['POST', 'PATCH'].includes(q.method()) && /\/api\/orders/.test(q.url())) bodies.push({ method: q.method(), body: q.postDataJSON() }) })
    const shot = (name) => page.waitForTimeout(300).then(() => page.screenshot({ path: join(shots, `${w}-${name}.png`) }))
    const noScroll = async (name) => {
      const m = await page.evaluate(() => { const d = [...document.querySelectorAll('dialog[open] .modal__body')].at(-1); return [document.documentElement.scrollWidth - document.documentElement.clientWidth, d ? d.scrollWidth - d.clientWidth : 0] })
      check(`sin scroll horizontal: ${name}`, m[0] <= 0 && m[1] <= 0, m)
    }
    const wizard = page.locator('dialog.order-wizard')
    const btn = (name, exact = false) => wizard.getByRole('button', { name, exact })
    const step = (name) => wizard.getByRole('navigation').getByRole('button', { name })
    const search = (label, value) => wizard.getByRole('searchbox', { name: label }).fill(value)

    await page.goto(origin)
    await page.getByLabel('Email').fill(`ui-${w}@qa.test`)
    await page.getByLabel('Contraseña', { exact: true }).fill(P)
    await page.getByRole('button', { name: 'Ingresar', exact: true }).click()
    await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: 'Pedidos' }).click()
    await page.getByRole('button', { name: 'Nuevo pedido' }).click()

    // Cliente
    await wizard.getByText('Se ven 20 de 121').waitFor()
    check('ningun cliente viene elegido', (await wizard.locator('[aria-pressed="true"]').count()) === 0)
    await step('Revisar').click()
    check('no deja saltear el cliente', await wizard.getByText('Elegí un cliente.').isVisible())
    await search('Buscar cliente', '0981 123')
    await wizard.getByRole('button', { name: /Zoila Última/ }).waitFor()
    await shot('1-cliente'); await noScroll('cliente')
    await wizard.getByRole('button', { name: /Zoila Última/ }).click()
    check('elegir cliente pasa a productos', (await step('Productos').getAttribute('aria-current')) === 'step')

    // Productos
    await btn('Siguiente').click()
    check('no deja seguir sin productos', await wizard.getByText('Agregá al menos un producto.').isVisible())
    await search('Buscar producto', 'zucchini al')
    await btn('Agregar Zucchini al final').click()
    await btn('Sumar Zucchini al final').click()
    const qty = (name) => wizard.getByLabel(`Cantidad de ${name}`)
    check('producto despues del 100 y paso de 0,5 kg', (await qty('Zucchini al final').inputValue()) === '1')
    await btn('Quitar Zucchini al final').click()
    await search('Buscar producto', 'zanahoria')
    await btn('Agregar Zanahoria').waitFor()
    check('no ofrece insumos', (await wizard.getByText('Zanahoria cruda insumo').count()) === 0)
    await btn('Agregar Zanahoria').click()
    await wizard.getByLabel('Corte de Zanahoria').waitFor()
    await btn('Agregar Zanahoria').click()
    const cutSelects = wizard.getByLabel('Corte de Zanahoria')
    await cutSelects.nth(1).waitFor()
    const chosen = await cutSelects.evaluateAll((els) => els.map((e) => e.selectedOptions[0].textContent.trim()))
    check('segundo toque usa el otro corte', chosen[0] === 'Cubos' && chosen[1].startsWith('Rodajas'), chosen)
    await search('Buscar producto', 'combo')
    for (let i = 0; i < 2; i++) { await btn('Agregar Combo familiar').click(); await qty('Combo familiar').waitFor() }
    check('repetir un producto suma cantidad', (await qty('Combo familiar').inputValue()) === '2')
    await qty('Combo familiar').fill('0')
    await btn('Siguiente').click()
    check('marca la cantidad invalida', await wizard.getByText('La cantidad tiene que ser mayor a 0.').isVisible())
    await qty('Combo familiar').fill('2')
    // 0,5 x 10.000 + 0,5 x 12.000 + 2 x 25.000
    check('total en el boton', /61\.000/.test(await btn('Siguiente').textContent()), await btn('Siguiente').textContent())
    await shot('2-productos'); await noScroll('productos')
    await btn('Siguiente').click()

    // Entrega
    await btn('Siguiente').click()
    check('pide elegir la entrega', await wizard.getByText('Elegí cómo se entrega el pedido.').isVisible())
    await wizard.getByText('Envío', { exact: true }).click()
    await btn('Siguiente').click()
    check('pide la direccion', await wizard.getByText('Escribí la dirección de envío.').isVisible())
    await wizard.locator('select').selectOption(t.centro.id)
    await wizard.getByLabel('Dirección').fill('Av. España 1234')
    await btn('Mañana').click()
    await wizard.getByText('Efectivo').click()
    check('el total suma el envio', /76\.000/.test(await btn('Siguiente').textContent()))
    await shot('3-entrega'); await noScroll('entrega')
    await btn('Siguiente').click()
    await wizard.getByText('Av. España 1234').waitFor()
    await shot('4-revisar'); await noScroll('revisar')

    // Cerrar con datos cargados pregunta
    let asked = ''
    page.once('dialog', (d) => { asked = d.message(); void d.dismiss() })
    await page.keyboard.press('Escape')
    check('cerrar pregunta y no pierde el pedido', asked.startsWith('¿Cerrar sin guardar?') && (await wizard.isVisible()), asked)

    // Corte de red
    await page.route('**/api/orders', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
    await btn('Crear pedido').click()
    await wizard.getByText('Se cortó la conexión').waitFor()
    check('sin conexion avisa que se puede reintentar', await wizard.getByText('no se duplica').isVisible())
    await page.unroute('**/api/orders')

    // Doble toque
    await page.route('**/api/orders', async (route) => { await sleep(500); await route.continue() })
    bodies.length = 0
    await btn('Crear pedido').evaluate((el) => { el.click(); el.click() })
    await page.getByText('PED-000001 creado.').waitFor()
    await page.unroute('**/api/orders')
    check('doble toque crea un solo pedido', bodies.length === 1 && sql(`SELECT count(*) FROM orders WHERE organization_id='${t.organization.id}'`) === '1', bodies.length)
    const row = sql(`SELECT total::int, delivery_fee::int, fulfillment_type, delivery_zone_name, delivery_address, payment_method, requested_delivery_date = (NOW() AT TIME ZONE 'America/Asuncion')::date + 1, order_date = (NOW() AT TIME ZONE 'America/Asuncion')::date FROM orders WHERE organization_id='${t.organization.id}'`)
    check('se guarda todo, con las fechas de Paraguay', row === '76000|15000|delivery|Centro|Av. España 1234|cash|t|t', row)

    // Editar: cambian los precios en el catalogo y se toca solo la nota
    sql(`UPDATE products SET sale_price = sale_price * 2 WHERE organization_id='${t.organization.id}'; UPDATE delivery_zones SET fee = 99000 WHERE id='${t.centro.id}'`)
    const openEdit = async () => {
      await page.getByRole('button', { name: /PED-000001/ }).first().click()
      await page.getByRole('button', { name: 'Editar', exact: true }).click()
      await wizard.waitFor()
    }
    await openEdit()
    check('editar abre en Revisar con el precio acordado', (await step('Revisar').getAttribute('aria-current')) === 'step' && /76\.000/.test(await btn('Guardar cambios').textContent()), await btn('Guardar cambios').textContent())
    check('sin cambios no se puede guardar', await btn('Guardar cambios').isDisabled())
    await btn('Cambiar entrega').click()
    await wizard.getByLabel('Notas (opcional)').fill('Tocar timbre')
    await btn('Siguiente').click()
    bodies.length = 0
    await btn('Guardar cambios').click()
    await wizard.waitFor({ state: 'detached' })
    check('manda solo la nota', JSON.stringify(bodies[0]?.body) === '{"notes":"Tocar timbre"}', bodies)
    check('la nota no cambia el total', sql(`SELECT total::int FROM orders WHERE organization_id='${t.organization.id}'`) === '76000')

    // Editar productos
    await page.getByRole('button', { name: 'Editar', exact: true }).click()
    await btn('Cambiar productos').click()
    await wizard.getByText('todo el pedido pasa a los precios de hoy').waitFor()
    await btn('Sumar Combo familiar').click()
    await btn('Siguiente').click(); await btn('Siguiente').click()
    // 0,5 x 20.000 + 0,5 x 22.000 + 3 x 50.000 + envio acordado 15.000
    const shown = await btn('Guardar cambios').textContent()
    check('al cambiar productos muestra precios de hoy y envio acordado', /186\.000/.test(shown), shown)
    bodies.length = 0
    await btn('Guardar cambios').click()
    await wizard.waitFor({ state: 'detached' })
    const saved = sql(`SELECT total::int FROM orders WHERE organization_id='${t.organization.id}'`)
    check('lo guardado coincide con lo mostrado', saved === '186000', saved)
    check('manda solo los productos', JSON.stringify(Object.keys(bodies[0]?.body ?? {})) === '["items"]', bodies)
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click()

    // Cliente inactivo: se puede editar la nota
    sql(`UPDATE customers SET is_active = false WHERE id='${t.zoila.id}'`)
    await openEdit()
    await btn('Cambiar entrega').click()
    await wizard.getByLabel('Notas (opcional)').fill('Otra nota')
    await btn('Siguiente').click()
    await btn('Guardar cambios').click()
    await wizard.waitFor({ state: 'detached' })
    check('se edita aunque el cliente este inactivo', sql(`SELECT notes FROM orders WHERE order_number='PED-000001' AND organization_id='${t.organization.id}'`) === 'Otra nota')
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click()

    // Stock insuficiente al editar un pedido confirmado
    const orderId = sql(`SELECT id FROM orders WHERE organization_id='${t.organization.id}'`)
    const warehouse = (await t.must('POST', '/warehouses', { name: 'Central' })).warehouse
    const adjust = await call('POST', '/inventory/adjustments', { warehouseId: warehouse.id, productId: t.combo.id, newQuantity: 3, reason: 'Carga de prueba' }, t.token)
    const adjust2 = await call('POST', '/inventory/adjustments', { warehouseId: warehouse.id, productId: t.zanahoria.id, newQuantity: 5, reason: 'Carga de prueba' }, t.token)
    const confirmed = await call('PATCH', `/orders/${orderId}/status`, { status: 'confirmed', warehouseId: warehouse.id }, t.token)
    check('confirmar reserva stock', confirmed.status === 200, [adjust, adjust2, confirmed])
    await openEdit()
    await btn('Cambiar productos').click()
    await btn('Sumar Combo familiar').click()
    await btn('Siguiente').click(); await btn('Siguiente').click()
    await btn('Guardar cambios').click()
    await wizard.getByText('Stock insuficiente en Central').waitFor()
    check('stock insuficiente: se ve en Revisar', true)
    await shot('5-sin-stock')
    page.once('dialog', (d) => void d.accept())
    await wizard.getByRole('button', { name: 'Cerrar', exact: true }).click()
    await wizard.waitFor({ state: 'detached' })
    check('cerrar descartando los cambios', true)
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click()

    // Cliente nuevo desde el pedido, con los opcionales vacios
    await page.getByRole('button', { name: 'Nuevo pedido' }).click()
    await search('Buscar cliente', '0971 555 000')
    await wizard.getByText('Ningún cliente coincide.').waitFor()
    await btn('Crear cliente "0971 555 000"').click()
    check('lo buscado pasa al telefono', (await wizard.getByLabel('Teléfono').inputValue()) === '0971 555 000')
    await wizard.getByLabel('Nombre').fill('Nora Nueva')
    await shot('6-cliente-nuevo'); await noScroll('cliente nuevo')
    await btn('Crear y elegir').click()
    await search('Buscar producto', 'combo')
    check('crea el cliente y sigue en productos', (await step('Productos').getAttribute('aria-current')) === 'step' && (await wizard.getByText('Nora Nueva').count()) === 1)
    await btn('Agregar Combo familiar').click()
    await qty('Combo familiar').waitFor()
    await btn('Siguiente').click()
    await wizard.getByText('Retira en el local').click()
    await btn('Siguiente').click()
    await btn('Crear pedido').click()
    await page.getByText('PED-000002 creado.').waitFor()
    check('pedido con retiro', sql(`SELECT fulfillment_type || ' ' || delivery_fee::int FROM orders WHERE order_number='PED-000002' AND organization_id='${t.organization.id}'`) === 'pickup 0')

    // Clientes: alta con opcionales vacios
    await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: 'Clientes' }).click()
    await page.getByRole('button', { name: 'Nuevo cliente' }).first().click()
    await page.getByLabel('Nombre', { exact: true }).first().fill('Carla Clientes')
    await page.getByRole('button', { name: /^(Guardar|Crear)/ }).first().click()
    await sleep(800)
    check('alta desde Clientes con opcionales vacios', sql(`SELECT count(*) FROM customers WHERE name='Carla Clientes' AND organization_id='${t.organization.id}'`) === '1')

    check('total = productos + envio', sql('SELECT count(*) FROM orders WHERE total <> subtotal + delivery_fee') === '0')
    check('sin errores en la consola del navegador', problems.length === 0, problems)
    await ctx.close()
  }
  check('sin errores 500 en la API', !log.includes('"statusCode":500') && !log.includes('"level":50'), log.split('\n').filter((l) => l.includes('"level":50')).slice(0, 2))
} catch (error) {
  failed++
  console.error('ERROR', error)
  let n = 0
  for (const c of browser?.contexts() ?? []) for (const p of c.pages()) await p.screenshot({ path: join(scratch, `error-93-${n++}.png`) })
} finally {
  await browser?.close(); api?.kill(); web.close(); await sleep(300)
  sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`, 'postgres')
}
console.log(`\n${passed} OK, ${failed} FAIL`)
process.exit(failed ? 1 : 0)
