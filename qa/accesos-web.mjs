// Verificacion por navegador de la mision 9.2 (dist + API, mismo origen, base descartable).
import http from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'

const [root, playwrightPath, dist, scratch] = process.argv.slice(2)
const { chromium } = createRequire(import.meta.url)(playwrightPath)
const backend = join(root, 'backend'), shots = join(scratch, 'capturas', 'accesos')
mkdirSync(shots, { recursive: true })

const DB = 'gastronexo_ui92', API = 3194, WEB = 5194, origin = `http://localhost:${WEB}`
const env = {
  ...process.env, NODE_ENV: 'development', PORT: String(API),
  DATABASE_URL: `postgresql://gastronexo:gastronexo-dev@localhost:5432/${DB}`,
  JWT_SECRET: 'ui92-Zk3v9QpLx7Rt2Wm8Yb4Nc6Hd1Jf5Gs0', JWT_EXPIRES_IN: '8h',
  FRONTEND_ORIGIN: origin, PUBLIC_APP_URL: origin, NOTIFICATIONS_WORKER_ENABLED: 'false',
  AUTH_REGISTER_MAX_PER_HOUR: '100', AUTH_LOGIN_MAX_ATTEMPTS: '100',
  RESEND_API_KEY: '', EMAIL_FROM: '', TELEGRAM_BOT_TOKEN: '',
}
const sql = (q, db = DB) => execFileSync('docker', ['exec', '-i', 'gastronexo-postgres', 'psql', '-U', 'gastronexo', '-d', db, '-At', '-c', q], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim()
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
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
const check = (name, okay, extra = '') => { okay ? passed++ : failed++; console.log(`${okay ? 'OK  ' : 'FAIL'} ${name}${okay ? '' : ` -> ${JSON.stringify(extra)}`}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`, 'postgres'); sql(`CREATE DATABASE ${DB}`, 'postgres')
let api, browser
try {
  execFileSync('node', ['dist/db/migrate.js'], { cwd: backend, env })
  api = spawn('node', ['dist/server.js'], { cwd: backend, env, stdio: 'ignore' })
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://localhost:${API}/ready`)).ok) break } catch {} await sleep(250) }
  browser = await chromium.launch()

  for (const [w, h, mobile] of [[1440, 900, false], [390, 844, true]]) {
    const id = String(w), P = 'clave-original-1'
    console.log(`\n--- ${w}px ---`)
    const problems = []
    const open = async () => {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, permissions: ['clipboard-read', 'clipboard-write'] })
      const page = await ctx.newPage()
      page.setDefaultTimeout(8000)
      page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) console.log('   ', r.status(), r.request().method(), r.url().replace(origin, '')) })
      page.on('pageerror', (e) => problems.push(e.message))
      // Los 4xx esperados (401 sin sesion, 400 de link usado) el navegador los anota como error de red.
      page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource.*(400|401|409)/.test(m.text())) problems.push(m.text()) })
      return page
    }
    const shot = (page, name) => page.screenshot({ path: join(shots, `${id}-${name}.png`) })
    const noScroll = async (page, name) => {
      const m = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])
      check(`sin scroll horizontal: ${name}`, m[0] <= m[1], m)
    }
    const signIn = async (page, email, password) => {
      await page.goto(origin)
      await page.getByLabel('Email').fill(email)
      await page.getByLabel('Contraseña', { exact: true }).fill(password)
      await page.getByRole('button', { name: 'Ingresar', exact: true }).click()
    }
    const inApp = (page) => page.getByRole('button', { name: 'Cerrar sesión' }).waitFor()

    const owner = await open()
    await owner.goto(origin)
    await owner.getByRole('button', { name: 'Crear cuenta para tu negocio' }).click()
    await owner.getByLabel('Tu nombre').fill('Diana Dueña')
    await owner.getByLabel('Email').fill(`duena${id}@qa.test`)
    await owner.getByLabel(/^Contraseña/).fill(P)
    await owner.getByLabel('Nombre del negocio').fill(`Cocina ${id}`)
    await owner.getByRole('button', { name: 'Crear cuenta', exact: true }).click()
    await inApp(owner)

    // Invitar
    await owner.getByRole('button', { name: 'Miembros' }).click()
    await owner.getByLabel('Email').fill(`omar${id}@qa.test`)
    await owner.locator('.members-form select').selectOption('operator')
    await owner.getByRole('button', { name: 'Crear invitación' }).click()
    const dialog = owner.getByRole('dialog')
    await dialog.waitFor()
    const inviteUrl = await dialog.getByLabel('Link', { exact: true }).inputValue()
    check('la invitacion muestra el link', inviteUrl.startsWith(`${origin}/invitacion#`), inviteUrl)
    await dialog.getByRole('button', { name: 'Copiar link' }).click()
    await dialog.getByText('Link copiado.').waitFor()
    check('copiar link', (await owner.evaluate(() => navigator.clipboard.readText())) === inviteUrl)
    const wa = await dialog.getByRole('link', { name: 'Enviar por WhatsApp' }).getAttribute('href')
    check('WhatsApp lleva el link completo', decodeURIComponent(wa).endsWith(inviteUrl), wa)
    await shot(owner, '1-invitacion-link'); await noScroll(owner, 'ventana del link')
    await dialog.getByRole('button', { name: 'Cerrar' }).click()
    await owner.getByText('Invitaciones pendientes').waitFor()
    await shot(owner, '2-miembros'); await noScroll(owner, 'Miembros')

    // Aceptar con cuenta nueva
    const omar = await open()
    await omar.goto(inviteUrl)
    await omar.getByRole('heading', { name: `Sumate a Cocina ${id}` }).waitFor()
    await shot(omar, '3-aceptar'); await noScroll(omar, 'invitacion')
    await omar.getByLabel('Tu nombre').fill('Omar Operador')
    await omar.getByLabel(/^Contraseña/).fill(P)
    await omar.getByLabel('Repetí la contraseña').fill('otra-distinta')
    await omar.getByRole('button', { name: 'Crear cuenta y entrar' }).click()
    check('avisa si las claves no coinciden', await omar.getByText('Las contraseñas no coinciden.').isVisible())
    await omar.getByLabel('Repetí la contraseña').fill(P)
    await omar.getByRole('button', { name: 'Crear cuenta y entrar' }).click()
    await inApp(omar)
    check('entra directo a la consola, sin el token en la URL', omar.url() === `${origin}/`, omar.url())
    check('queda en el negocio que lo invito, y solo en ese', JSON.stringify(await omar.locator('#organization-switcher option').allTextContents()) === JSON.stringify([`Cocina ${id}`]))
    check('operador no ve Miembros', (await omar.getByRole('button', { name: 'Miembros' }).count()) === 0)
    const reused = await open()
    await reused.goto(inviteUrl)
    await reused.getByRole('heading', { name: 'No se puede usar este link' }).waitFor()
    check('invitacion usada: aviso claro', true)
    await shot(reused, '4-link-usado')

    // Link de contrasena
    await owner.reload(); await inApp(owner)
    await owner.getByRole('button', { name: 'Miembros' }).click()
    await owner.getByRole('cell', { name: 'Omar Operador' }).waitFor()
    check('boton de clave solo para Omar (no para la dueña)', (await owner.getByRole('button', { name: 'Link de contraseña' }).count()) === 1)
    await owner.getByRole('button', { name: 'Link de contraseña' }).click()
    const resetUrl = await owner.getByRole('dialog').getByLabel('Link', { exact: true }).inputValue()
    await owner.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click()
    const reset = await open()
    await reset.goto(resetUrl)
    await reset.getByLabel(/^Contraseña/).fill('clave-nueva-22')
    await reset.getByLabel('Repetí la contraseña').fill('clave-nueva-22')
    await shot(reset, '5-restablecer'); await noScroll(reset, 'restablecer')
    await reset.getByRole('button', { name: 'Guardar contraseña' }).click()
    await reset.getByRole('heading', { name: 'Contraseña actualizada' }).waitFor()
    await omar.reload()
    await omar.getByRole('button', { name: 'Ingresar', exact: true }).waitFor()
    check('la sesion abierta de Omar se cerro', true)
    await signIn(omar, `omar${id}@qa.test`, 'clave-nueva-22'); await inApp(omar)
    check('entra con la clave nueva', true)

    // Cambio de clave propio
    await omar.getByRole('button', { name: 'Cambiar contraseña' }).click()
    const change = omar.getByRole('dialog')
    await change.getByLabel('Contraseña actual').fill('no-es-esta-clave')
    await change.getByLabel('Contraseña nueva', { exact: true }).fill('clave-propia-33')
    await change.getByLabel('Repetí la contraseña nueva').fill('clave-propia-33')
    await change.getByRole('button', { name: 'Guardar contraseña' }).click()
    await change.getByText('La contraseña actual no es correcta.').waitFor()
    await shot(omar, '6-cambiar'); await noScroll(omar, 'cambiar clave')
    await change.getByLabel('Contraseña actual').fill('clave-nueva-22')
    await change.getByRole('button', { name: 'Guardar contraseña' }).click()
    await change.getByText('Contraseña actualizada.').waitFor()
    await omar.reload(); await inApp(omar)
    check('cambia la clave y la sesion sigue abierta', true)

    // Cuenta existente que se suma a otro negocio
    const other = await open()
    await other.goto(origin)
    const r = await other.evaluate(async ([n]) => {
      const headers = { 'Content-Type': 'application/json', 'X-Gastronexo-Client': 'web' }
      const post = (p, b) => fetch(p, { method: 'POST', headers, body: JSON.stringify(b) }).then((x) => x.json())
      await post('/api/auth/register', { fullName: 'Otro', email: `otro${n}@qa.test`, password: 'clave-original-1', organizationName: `Segundo ${n}`, organizationSlug: `segundo-${n}` })
      return post('/api/organization/invitations', { email: `omar${n}@qa.test`, role: 'viewer' })
    }, [id])
    const join2 = await open()
    await join2.goto(r.url)
    await join2.getByText('Ya tenés una cuenta').waitFor()
    check('cuenta existente: pide solo la clave', (await join2.getByLabel('Tu nombre').count()) === 0 && (await join2.getByLabel('Repetí la contraseña').count()) === 0)
    await join2.getByLabel('Contraseña', { exact: true }).fill('clave-propia-33')
    await join2.getByRole('button', { name: 'Aceptar invitación' }).click()
    await inApp(join2)
    check('queda con los dos negocios', (await join2.locator('#organization-switcher option').count()) === 2)
    await owner.reload(); await inApp(owner)
    await owner.getByRole('button', { name: 'Miembros' }).click()
    await owner.getByRole('cell', { name: 'Omar Operador' }).waitFor()
    check('con dos negocios ya no se ofrece el link de clave', (await owner.getByRole('button', { name: 'Link de contraseña' }).count()) === 0)

    // Cancelar invitacion
    await owner.getByLabel('Email').fill(`cancela${id}@qa.test`)
    await owner.getByRole('button', { name: 'Crear invitación' }).click()
    await owner.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click()
    owner.once('dialog', (d) => d.accept())
    await owner.getByRole('button', { name: 'Cancelar', exact: true }).click()
    await owner.getByText('Invitación cancelada.').waitFor()
    check('cancelar invitacion', (await owner.getByText('Invitaciones pendientes').count()) === 0)

    // Olvide mi clave, sin email configurado
    const forgot = await open()
    await forgot.goto(origin)
    await shot(forgot, '7-ingreso')
    await forgot.getByRole('button', { name: 'Olvidé mi contraseña' }).click()
    await forgot.getByLabel('Email').fill(`omar${id}@qa.test`)
    await forgot.getByRole('button', { name: 'Enviar link' }).click()
    await forgot.getByText('El envío de emails todavía no está activado').waitFor()
    check('sin email configurado explica que hacer', true)
    await shot(forgot, '8-olvide'); await noScroll(forgot, 'olvide mi clave')
    const broken = await open()
    await broken.goto(`${origin}/restablecer`)
    await broken.getByText('El link está incompleto').waitFor()
    check('link incompleto: aviso claro', true)

    check('sin errores en la consola del navegador', problems.length === 0, problems)
  }
} catch (error) {
  failed++
  console.error('ERROR', error)
  let n = 0
  for (const c of browser?.contexts() ?? []) for (const p of c.pages()) { await p.screenshot({ path: join(scratch, `error-accesos-${n++}.png`) }); console.log(p.url().split('#')[0], (await p.locator('body').innerText()).slice(0, 500)) }
} finally {
  await browser?.close(); api?.kill(); web.close(); await sleep(300)
  sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`, 'postgres')
}
console.log(`\n${passed} OK, ${failed} FAIL`)
process.exit(failed ? 1 : 0)
