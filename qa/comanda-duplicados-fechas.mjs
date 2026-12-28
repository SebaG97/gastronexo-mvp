// Mision 9.4: duplicados, fechas (API en UTC) y comanda en PDF. Base descartable.
import http from 'node:http'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'

const [root, playwrightPath, dist, scratch] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(playwrightPath)
const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
const backend = join(root, 'backend'), shots = join(scratch, 'capturas', 'comanda')
mkdirSync(shots, { recursive: true })

const DB = 'gastronexo_qa94', API = 3198, WEB = 5198, origin = `http://localhost:${WEB}`
const dateIn = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
const utcToday = dateIn('UTC')
const otherZone = ['Etc/GMT+12', 'Etc/GMT-14'].find((zone) => dateIn(zone) !== utcToday)
const baseEnv = {
  ...process.env, TZ: 'UTC', NODE_ENV: 'development', PORT: String(API),
  DATABASE_URL: `postgresql://gastronexo:gastronexo-dev@localhost:5432/${DB}`,
  JWT_SECRET: 'qa94-Zk3v9QpLx7Rt2Wm8Yb4Nc6Hd1Jf5Gs0', JWT_EXPIRES_IN: '8h', FRONTEND_ORIGIN: origin,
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
async function call(method, path, body, token, headers = {}) {
  const res = await fetch(`http://localhost:${API}/api${path}`, {
    method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
let api, log = ''
async function startApi(extra = {}) {
  api = spawn('node', ['dist/server.js'], { cwd: backend, env: { ...baseEnv, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] })
  api.stdout.on('data', (d) => (log += d)); api.stderr.on('data', (d) => (log += d))
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://localhost:${API}/ready`)).ok) return } catch {} await sleep(250) }
  throw new Error('la API no arranco')
}
async function stopApi() { const done = new Promise((r) => api.once('exit', r)); api.kill(); await done }

const P = 'clave-original-1'
async function seed(slug) {
  const { token, organization, user } = (await call('POST', '/auth/register', { fullName: 'Diana', email: `${slug}@qa.test`, password: P, organizationName: `Cocina ${slug}`, organizationSlug: slug })).body
  const must = async (m, p, b) => { const r = await call(m, p, b, token); if (r.status >= 300) throw new Error(`${m} ${p}: ${JSON.stringify(r)}`); return r.body }
  const product = async (name, unit, salePrice, extra = {}) => (await must('POST', '/products', { name, unit, productType: 'finished_product', cost: 1000, isSellable: true, isCatalogVisible: true, salePrice, ...extra })).product
  const zanahoria = await product('Zanahoria', 'kg', 10000)
  const combo = await product('Combo familiar', 'box', 25000)
  const cut = (await must('POST', '/cut-types', { name: 'Rodajas' })).cutType
  await must('POST', `/products/${zanahoria.id}/cut-options`, { cutTypeId: cut.id, isDefault: true, priceModifier: 0 })
  const customer = (await must('POST', '/customers', { name: 'Zoila Última', phone: '0981 123 456' })).customer
  return { token, organization, user, must, zanahoria, combo, cut, customer }
}
/** Texto y tamaño (mm) de cada hoja de un PDF. */
async function readPdf(path) {
  const document = await getDocument({ data: new Uint8Array(readFileSync(path)), verbosity: 0 }).promise
  const pages = []
  for (let n = 1; n <= document.numPages; n++) {
    const page = await document.getPage(n)
    const { items } = await page.getTextContent()
    const text = items.map((item) => item.str + (item.hasEOL ? '\n' : '')).join('').normalize('NFC').replace(/\s+/g, ' ')
    pages.push({ text, size: page.view.slice(2).map((v) => Math.round((v * 25.4) / 72)).join('x') })
  }
  return pages
}

sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`, 'postgres'); sql(`CREATE DATABASE ${DB}`, 'postgres')
let browser
try {
  const migrated = execFileSync('node', ['dist/db/migrate.js'], { cwd: backend, env: baseEnv, encoding: 'utf8' })
  check('migraciones desde cero (16)', (migrated.match(/Applied/g) ?? []).length === 16, migrated)

  console.log('\n--- duplicados ---')
  await startApi()
  const a = await seed('dup-a'), b = await seed('dup-b')
  const orderBody = (t, extra = {}) => ({ customerId: t.customer.id, items: [{ productId: t.combo.id, quantity: 2 }], ...extra })
  const create = (t, key, extra) => call('POST', '/orders', orderBody(t, extra), t.token, key ? { 'Idempotency-Key': key } : {})
  const count = (t) => Number(sql(`SELECT count(*) FROM orders WHERE organization_id='${t.organization.id}'`))
  const lastNumber = (t) => sql(`SELECT last_number FROM order_number_sequences WHERE organization_id='${t.organization.id}'`)
  const key = randomUUID()
  let r = await create(a, key)
  const first = r.body.order
  check('primer intento -> 201', r.status === 201, r)
  r = await create(a, key)
  check('mismo intento -> 200, mismo pedido', r.status === 200 && r.body.replayed === true && r.body.order.id === first.id && r.body.transitions.includes('confirmed') && count(a) === 1, r)
  r = await create(a, key, { notes: 'cambio' })
  check('datos distintos -> 409 con el numero', r.status === 409 && r.body.code === 'order_already_created' && r.body.message.includes(first.orderNumber) && count(a) === 1, r)
  check('otra clave -> otro pedido', (await create(a, randomUUID())).status === 201 && count(a) === 2)
  check('sin clave sigue funcionando', (await create(a)).status === 201 && (await create(a)).status === 201 && count(a) === 4)
  check('clave corta -> 400', (await create(a, 'corta')).status === 400)
  check('la misma clave en otro negocio no se cruza', (await create(b, key)).status === 201)
  const invited = await call('POST', '/organization/invitations', { email: 'colega@qa.test', role: 'operator' }, a.token)
  const colleague = (await call('POST', '/auth/invitations/accept', { token: invited.body.url.split('#')[1], fullName: 'Colega', password: P })).body
  r = await create({ ...a, token: colleague.token }, key)
  check('la misma clave de otra persona no devuelve un pedido ajeno', r.status === 201 && r.body.order.id !== first.id, r)
  const failKey = randomUUID()
  check('un intento rechazado no queda tomado', (await create(a, failKey, { items: [{ productId: randomUUID(), quantity: 1 }] })).status === 404 && (await create(a, failKey)).status === 201)
  const before = count(a), numberBefore = Number(lastNumber(a)), raceKey = randomUUID()
  const race = await Promise.all(Array.from({ length: 8 }, () => create(a, raceKey)))
  check('8 simultaneos: 1x201 + 7x200, un pedido', race.filter((x) => x.status === 201).length === 1 && race.filter((x) => x.status === 200).length === 7 && new Set(race.map((x) => x.body.order.id)).size === 1 && count(a) === before + 1, race.map((x) => x.status))
  check('los repetidos no gastan numeros', Number(lastNumber(a)) === numberBefore + 1, [numberBefore, lastNumber(a)])
  await call('PATCH', `/orders/${first.id}`, { notes: 'editado despues' }, a.token)
  r = await create(a, key)
  check('reintento tardio devuelve el pedido actual', r.status === 200 && r.body.order.notes === 'editado despues', r)

  console.log('\n--- fechas (API en UTC) ---')
  r = await create(a, null, { orderDate: '2026-12-01', requestedDeliveryDate: '2026-12-02' })
  const dated = r.body.order
  check('el detalle devuelve fechas sin hora', dated.orderDate === '2026-12-01' && dated.requestedDeliveryDate === '2026-12-02', [dated.orderDate, dated.requestedDeliveryDate])
  r = await call('GET', '/orders?pageSize=100', null, a.token)
  check('el historial tambien', r.body.orders.find((o) => o.id === dated.id)?.orderDate === '2026-12-01', r.body.orders?.[0])
  r = await call('GET', '/orders?from=2026-12-01&to=2026-12-01&pageSize=100', null, a.token)
  check('el filtro por fecha incluye ese dia', r.body.orders?.some((o) => o.id === dated.id), r)
  const shopWarehouse = (await a.must('POST', '/warehouses', { name: 'Tienda' })).warehouse
  await a.must('POST', '/inventory/adjustments', { warehouseId: shopWarehouse.id, productId: a.combo.id, newQuantity: 50, reason: 'Carga de prueba' })
  const store = await call('PUT', '/storefront/settings', { isEnabled: true, displayName: 'Tienda QA', tagline: null, contactPhone: '0981123456', whatsappPhone: null, contactEmail: null, pickupAddress: 'Calle 1', openingHours: null, cutoffNotice: null, minOrderAmount: 0, allowsPickup: true, allowsDelivery: false, paymentMethods: ['cash'], transferDetails: null }, a.token)
  const shopBody = { items: [{ productId: a.combo.id, quantity: 1 }], contact: { name: 'Clara Web', phone: '0971222333' }, fulfillment: { type: 'pickup', requestedDate: '2027-01-15' }, payment: { method: 'cash' }, expectedTotal: 25000 }
  const shop = (k) => call('POST', '/public/stores/dup-a/orders', shopBody, null, { 'Idempotency-Key': k })
  await stopApi()

  await startApi({ BUSINESS_TIMEZONE: otherZone })
  const businessDay = dateIn(otherZone)
  console.log(`     negocio: ${businessDay} (${otherZone}) | servidor y base: ${utcToday}`)
  r = await create(a)
  check('"hoy" de un pedido sin fecha es el del negocio', r.body.order?.orderDate === businessDay, r.body.order?.orderDate)
  r = await call('GET', '/orders/board', null, a.token)
  check('el tablero usa el mismo dia', r.body.today === businessDay, r.body.today)
  let publicPath = execFileSync('node', ['-e', `const s=require('fs').readFileSync(${JSON.stringify(join(backend, 'src/modules/storefront/public.routes.ts'))},'utf8');console.log([...s.matchAll(/'(\\/[^']*orders)'/g)].map(m=>m[1])[0])`], { encoding: 'utf8' }).trim()
  publicPath = `/public${publicPath.replace(':slug', 'dup-a')}`
  const shopKey = randomUUID()
  const shopCall = (k) => call('POST', publicPath, shopBody, null, { 'Idempotency-Key': k })
  r = await shopCall(shopKey)
  check('compra en la tienda', store.status === 200 && r.status === 201, [store.status, publicPath, r])
  check('su fecha es la del negocio y la pedida no cambia', sql(`SELECT order_date || ' ' || requested_delivery_date FROM orders WHERE channel='storefront'`) === `${businessDay} 2027-01-15`, sql(`SELECT order_date, requested_delivery_date FROM orders WHERE channel='storefront'`))
  r = await shopCall(shopKey)
  check('la tienda sigue sin duplicar', r.status === 200 && r.body.replayed === true && sql(`SELECT count(*) FROM orders WHERE channel='storefront'`) === '1', r)
  const changed = await call('POST', publicPath, { ...shopBody, contact: { ...shopBody.contact, name: 'Otro Nombre' } }, null, { 'Idempotency-Key': shopKey })
  check('tienda: datos distintos -> 409 con el pedido guardado', changed.status === 409 && changed.body.code === 'order_already_created' && changed.body.order.orderNumber === r.body.order.orderNumber && !('hash' in r.body.order), changed)
  const repriced = await call('POST', publicPath, { ...shopBody, expectedTotal: 1 }, null, { 'Idempotency-Key': shopKey })
  check('tienda: otro total esperado no cuenta como cambio', repriced.status === 200 && repriced.body.replayed === true, repriced)
  sql("UPDATE orders SET idempotency_hash = NULL WHERE channel='storefront'")
  const legacy = await call('POST', publicPath, { ...shopBody, notes: 'distinto' }, null, { 'Idempotency-Key': shopKey })
  check('tienda: pedidos anteriores sin huella, como antes', legacy.status === 200 && sql("SELECT count(*) FROM orders WHERE channel='storefront'") === '1', legacy)
  await stopApi()

  // ---------- Navegador ----------
  await startApi()
  browser = await chromium.launch()
  for (const [w, h, mobile] of [[1440, 900, false], [390, 844, true]]) {
    console.log(`\n--- ${w}px ---`)
    const t = await seed(`ui-${w}`)
    const created = (await t.must('POST', '/orders', {
      customerId: t.customer.id, orderDate: '2026-12-01', requestedDeliveryDate: '2026-12-02', notes: 'Sin sal. Ñandutí, mbeju, kuñataĩ, ẽ ĩ ũ ỹ g̃. ₲ 5.000 🚫🧅\nTocar timbre.',
      fulfillment: { type: 'delivery', address: 'Av. Secreta 1234' }, paymentMethod: 'cash',
      items: [{ productId: t.zanahoria.id, cutTypeId: t.cut.id, quantity: 1.5 }, { productId: t.combo.id, quantity: 2 }],
    })).order
    const warehouse = (await t.must('POST', '/warehouses', { name: 'Central' })).warehouse
    const supplier = (await t.must('POST', '/suppliers', { name: 'Proveedor QA' })).supplier
    sql(`INSERT INTO purchase_orders (organization_id, supplier_id, warehouse_id, invoice_number, purchase_date, payment_method, total_amount, created_by_user_id) VALUES ('${t.organization.id}', '${supplier.id}', '${warehouse.id}', 'F-1', '2026-11-30', 'cash', 1000, '${t.user.id}')`)

    const problems = []
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, timezoneId: 'America/Asuncion' })
    await ctx.addInitScript(() => { window.__prints = 0; window.print = () => { window.__prints += 1 } })
    const requested = []
    const page = await ctx.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => problems.push(e.message))
    page.on('request', (q) => requested.push(q.url()))
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource.*(401|409|ERR_FAILED)/.test(m.text())) problems.push(m.text()) })
    const nav = (name) => page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name })
    const shot = (name) => page.waitForTimeout(300).then(() => page.screenshot({ path: join(shots, `${w}-${name}.png`) }))

    await page.goto(origin)
    await page.getByLabel('Email').fill(`ui-${w}@qa.test`)
    await page.getByLabel('Contraseña', { exact: true }).fill(P)
    await page.getByRole('button', { name: 'Ingresar', exact: true }).click()

    // Fechas en pantalla
    await page.getByText('30/11/2026').first().waitFor()
    check('Dashboard: fecha de compra', true)
    await nav('Compras').click()
    await page.getByRole('cell', { name: '30/11/2026' }).first().waitFor()
    check('Compras: fecha de compra', true)
    await nav('Pedidos').click()
    await page.getByRole('tab', { name: 'Historial' }).click()
    await page.getByText(/01\/12\/2026/).waitFor()
    check('Historial: fecha del pedido', true)
    await page.getByRole('tab', { name: 'Tablero' }).click()
    await page.getByRole('button', { name: /^Abrir PED-000001/ }).click()
    await page.getByText('02/12/2026').waitFor()
    check('Detalle: fecha de entrega', true)
    await shot('1-detalle')

    // Comanda: se edita por fuera con el detalle abierto
    await t.must('PATCH', `/orders/${created.id}`, { items: [{ productId: t.zanahoria.id, cutTypeId: t.cut.id, quantity: 2.5 }, { productId: t.combo.id, quantity: 1 }] })
    await page.getByRole('button', { name: 'Comanda' }).click()
    const modal = page.getByRole('dialog', { name: 'Comanda para la cocina' })
    const preview = modal.locator('.kitchen-ticket')
    await preview.waitFor()
    const text = await preview.innerText()
    check('trae la version actual del pedido', text.includes('2,5 kg') && text.includes('1 caja') && !text.includes('1,5 kg'), text)
    check('muestra lo que necesita la cocina', ['PED-000001', 'Para el 02/12/2026', 'Envío', 'Zoila Última', 'Corte: Rodajas', 'Sin sal.', '2 renglones'].every((s) => text.includes(s)), text)
    check('las notas van antes que los productos', text.indexOf('Sin sal.') < text.indexOf('2,5 kg'), text)
    check('sin precios, telefono ni direccion', !/Gs\.|0981|Secreta/.test(text), text)
    await shot('2-comanda')
    const overflow = await page.evaluate(() => [document.documentElement.scrollWidth - document.documentElement.clientWidth, ...[...document.querySelectorAll('dialog[open] .modal__body')].map((d) => d.scrollWidth - d.clientWidth)])
    check('sin scroll horizontal', overflow.every((v) => v <= 0), overflow)
    const download = async (name) => {
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), modal.getByRole('button', { name: 'Descargar PDF' }).click()])
      const path = join(scratch, `${w}-${name}.pdf`)
      await file.saveAs(path)
      await modal.getByRole('button', { name: 'Descargar PDF' }).waitFor()
      return { name: file.suggestedFilename(), pages: await readPdf(path) }
    }
    const isPdfLibrary = (url) => /pdfmake|vfs_fonts/.test(url)
    check('la libreria del PDF no se carga antes de usarla', !requested.some(isPdfLibrary), requested.filter(isPdfLibrary))
    check('sin opciones de papel ni boton de imprimir', (await modal.getByRole('radio').count()) === 0 && (await modal.getByRole('button', { name: /Imprimir/ }).count()) === 0)

    // Otra persona cambia el pedido con la comanda ya abierta
    await t.must('PATCH', `/orders/${created.id}`, { items: [{ productId: t.zanahoria.id, cutTypeId: t.cut.id, quantity: 3.5 }, { productId: t.combo.id, quantity: 1 }] })
    let pdf = await download('comanda')
    let pdfText = pdf.pages.map((p) => p.text).join(' ')
    check('descarga un PDF A4 con el numero de pedido', pdf.name === 'comanda-PED-000001.pdf' && pdf.pages.length === 1 && pdf.pages[0].size === '210x297', pdf)
    check('el PDF trae el ultimo cambio', pdfText.includes('3,5 kg') && !pdfText.includes('2,5 kg'), pdfText)
    check('la vista previa tambien se actualiza', (await preview.innerText()).includes('3,5 kg'))
    check('el PDF tiene lo que necesita la cocina', ['PED-000001', 'Para el 02/12/2026', 'Envío', 'Cliente: Zoila Última', '1 caja Combo familiar', 'Corte: Rodajas', 'Tocar timbre.', '2 renglones', 'hoja 1 de 1'].every((x) => pdfText.includes(x)), pdfText)
    check('el PDF muestra español y guarani', 'Ñandutí, mbeju, kuñataĩ, ẽ ĩ ũ ỹ'.split(' ').every((x) => pdfText.includes(x)), pdfText)
    check('₲ sale como Gs. y los emojis quedan marcados', pdfText.includes('Gs. 5.000 [emoji]'), pdfText)
    check('en el PDF las notas van antes que los productos', pdfText.indexOf('Sin sal.') < pdfText.indexOf('3,5 kg'), pdfText)
    check('el PDF no tiene precios, telefono ni direccion', !/Gs\. (?!5\.000)|0981|Secreta/.test(pdfText), pdfText)
    check('la libreria se carga al descargar', requested.some(isPdfLibrary))

    // Sin conexion al descargar
    await page.route(`**/api/orders/${created.id}`, (route) => route.abort())
    await modal.getByRole('button', { name: 'Descargar PDF' }).click()
    await modal.getByText('No se pudo actualizar el pedido').waitFor()
    check('sin conexion avisa y no descarga datos viejos', true)
    await page.unroute(`**/api/orders/${created.id}`)
    await download('reintento')
    check('despues se puede reintentar', (await modal.getByText('No se pudo actualizar el pedido').count()) === 0)
    await modal.getByRole('button', { name: 'Volver' }).click()

    // Pedido largo
    sql(`UPDATE order_items SET product_name_snapshot = 'Zanahoria orgánica seleccionada para ensalada de la casa' WHERE order_id='${created.id}' AND cut_type_id IS NOT NULL`)
    sql(`INSERT INTO order_items (order_id, organization_id, product_id, quantity, unit_price, cut_price_modifier, subtotal, product_name_snapshot, product_unit_snapshot) SELECT '${created.id}', '${t.organization.id}', '${t.combo.id}', 2, 1000, 0, 2000, 'Producto largo numero ' || n, 'portion' FROM generate_series(1, 40) n`)
    await page.getByRole('button', { name: 'Comanda' }).click()
    await modal.getByText('42 renglones').waitFor()
    pdf = await download('comanda-larga')
    pdfText = pdf.pages.map((p) => p.text).join(' ')
    check('PDF largo: varias hojas, cada una con su numero', pdf.pages.length >= 2 && pdf.pages.length <= 4 && pdf.pages.every((p, i) => p.text.includes(`PED-000001 · hoja ${i + 1} de ${pdf.pages.length}`)), pdf.pages.map((p) => p.text.slice(-80)))
    check('PDF largo: estan los 42 renglones', pdfText.includes('42 renglones') && Array.from({ length: 40 }, (_, i) => new RegExp(`2 porciones Producto largo numero ${i + 1}(?!\\d)`)).every((x) => x.test(pdfText)), pdfText)
    check('plural de las unidades', (await preview.innerText()).includes('2 porciones'))
    await modal.getByRole('button', { name: 'Volver' }).click()

    // Cancelado por otra persona con la comanda abierta
    await page.getByRole('button', { name: 'Comanda' }).click()
    await preview.waitFor()
    await t.must('PATCH', `/orders/${created.id}/status`, { status: 'cancelled' })
    let downloads = 0
    page.on('download', () => { downloads += 1 })
    await modal.getByRole('button', { name: 'Descargar PDF' }).click()
    await modal.getByText('Este pedido se canceló').waitFor()
    await sleep(500)
    check('cancelado con la comanda abierta: no descarga', downloads === 0 && (await modal.getByRole('button', { name: 'Descargar PDF' }).isDisabled()), downloads)
    check('nunca abre la impresion', (await page.evaluate(() => window.__prints)) === 0)
    await modal.getByRole('button', { name: 'Volver' }).click()
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click()

    // Duplicados: el pedido se guarda, pero la respuesta se pierde
    const orders = () => Number(sql(`SELECT count(*) FROM orders WHERE organization_id='${t.organization.id}'`))
    const wizard = page.locator('dialog.order-wizard')
    const btn = (name) => wizard.getByRole('button', { name })
    const loseResponse = async (route) => { if (route.request().method() !== 'POST') return route.continue(); await route.fetch(); await route.abort() }
    const fill = async () => {
      await page.getByRole('button', { name: 'Nuevo pedido' }).click()
      await btn(/Zoila Última/).click()
      await btn('Agregar Combo familiar').click()
      await wizard.getByLabel('Cantidad de Combo familiar').waitFor()
      await btn('Siguiente').click()
      await wizard.getByText('Retira en el local').click()
      await btn('Siguiente').click()
      await page.route('**/api/orders', loseResponse)
      await btn('Crear pedido').click()
      await wizard.getByText('no se duplica').waitFor()
      await page.unroute('**/api/orders', loseResponse)
    }
    await fill()
    check('se guardo aunque se perdio la respuesta', orders() === 2, orders())
    await btn('Crear pedido').click()
    await wizard.waitFor({ state: 'detached' })
    check('reintentar no lo duplica', orders() === 2, orders())

    await fill()
    check('un pedido nuevo usa otra clave', orders() === 3, orders())
    await btn('Cambiar productos').click()
    await btn('Sumar Combo familiar').click()
    await btn('Siguiente').click(); await btn('Siguiente').click()
    await btn('Crear pedido').click()
    await wizard.getByText(/ya se había guardado como PED-000003/).waitFor()
    check('si cambio algo, avisa y no duplica', orders() === 3, orders())
    await shot('4-ya-guardado')
    page.once('dialog', (d) => void d.accept())
    await wizard.getByRole('button', { name: 'Cerrar', exact: true }).click()
    await page.getByRole('button', { name: /^Abrir PED-000003/ }).waitFor()
    check('al cerrar, el pedido guardado aparece en el tablero', true)

    check('sin errores en la consola del navegador', problems.length === 0, problems)
    await ctx.close()
  }
  check('sin errores 500 en la API', !log.includes('"statusCode":500') && !log.includes('"level":50'), log.split('\n').filter((l) => l.includes('"level":50')).slice(0, 2))
} catch (error) {
  failed++
  console.error('ERROR', error)
  let n = 0
  for (const c of browser?.contexts() ?? []) for (const p of c.pages()) await p.screenshot({ path: join(scratch, `error-94-${n++}.png`) })
} finally {
  await browser?.close(); api?.kill(); web.close(); await sleep(300)
  sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`, 'postgres')
}
console.log(`\n${passed} OK, ${failed} FAIL`)
process.exit(failed ? 1 : 0)
