// Verificacion de la API de la mision 9.2 contra una base descartable.
import http from 'node:http'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'

const backend = join(process.argv[2], 'backend')
const DB = 'gastronexo_qa92'
const PORT = 3192
const base = `http://localhost:${PORT}/api`
const env = {
  ...process.env, NODE_ENV: 'development', PORT: String(PORT),
  DATABASE_URL: `postgresql://gastronexo:gastronexo-dev@localhost:5432/${DB}`,
  JWT_SECRET: 'qa92-Zk3v9QpLx7Rt2Wm8Yb4Nc6Hd1Jf5Gs0', JWT_EXPIRES_IN: '8h',
  PUBLIC_APP_URL: 'https://app.test/', RESEND_API_KEY: 'fake-resend-key', EMAIL_FROM: 'QA <qa@app.test>',
  EMAIL_API_BASE: 'http://localhost:3193', NOTIFICATIONS_WORKER_ENABLED: 'false',
  AUTH_REGISTER_MAX_PER_HOUR: '100', AUTH_LOGIN_MAX_ATTEMPTS: '10', CLIENT_IP_HEADER: 'x-qa-ip',
}
const sql = (q, db = DB) => execFileSync('docker', ['exec', '-i', 'gastronexo-postgres', 'psql', '-U', 'gastronexo', '-d', db, '-v', 'ON_ERROR_STOP=1', '-At', '-c', q], { encoding: 'utf8' }).trim()

let passed = 0, failed = 0
const check = (name, okay, extra = '') => { okay ? passed++ : failed++; console.log(`${okay ? 'OK  ' : 'FAIL'} ${name}${okay ? '' : ` -> ${JSON.stringify(extra)}`}`) }
let ipCounter = 0
async function call(method, path, body, { token, ip, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), 'x-qa-ip': ip ?? `10.0.0.${++ipCounter}`, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null, cookie: res.headers.get('set-cookie') }
}
const P = 'clave-original-1'
const reg = async (slug) => (await call('POST', '/auth/register', { fullName: `Dueno ${slug}`, email: `${slug}@qa.test`, password: P, organizationName: `Org ${slug}`, organizationSlug: slug })).body
const login = (email, password, organizationId) => call('POST', '/auth/login', { email, password, organizationId })
const invite = (token, email, role) => call('POST', '/organization/invitations', { email, role }, { token })
const tok = (url) => url.split('#')[1]
const accept = (url, body, opt) => call('POST', '/auth/invitations/accept', { token: tok(url), ...body }, opt)
const me = (token) => call('GET', '/auth/me', null, { token })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const mails = []
const mailServer = http.createServer((req, res) => {
  let data = ''
  req.on('data', (c) => (data += c)).on('end', () => { mails.push(JSON.parse(data)); res.setHeader('Content-Type', 'application/json'); res.end('{"id":"1"}') })
}).listen(3193)

sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`, 'postgres')
sql(`CREATE DATABASE ${DB}`, 'postgres')
let api
try {
  const run = () => execFileSync('node', ['dist/db/migrate.js'], { cwd: backend, env, encoding: 'utf8' })
  const first = run()
  check('migraciones desde cero (16)', (first.match(/Applied/g) ?? []).length === 16, first)
  check('segunda corrida sin cambios', !run().includes('Applied'))

  api = spawn('node', ['dist/server.js'], { cwd: backend, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  api.stdout.on('data', (d) => (log += d)); api.stderr.on('data', (d) => (log += d))
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://localhost:${PORT}/ready`)).ok) break } catch {} await sleep(250) }

  const A = await reg('org-a'), B = await reg('org-b')

  // --- invitaciones ---
  let r = await invite(A.token, 'Admin@QA.test', 'admin')
  check('owner invita admin; link con # y sin doble barra', r.status === 201 && /^https:\/\/app\.test\/invitacion#[\w-]{43}$/.test(r.body.url), r)
  const adminUrl = r.body.url
  check('la base guarda solo el hash', sql(`SELECT count(*) FROM organization_invitations WHERE token_hash='${tok(adminUrl)}'`) === '0')
  r = await call('POST', '/auth/invitations/preview', { token: tok(adminUrl) })
  check('vista previa, cuenta nueva', r.status === 200 && r.body.email === 'admin@qa.test' && r.body.hasAccount === false && r.body.organizationName === 'Org org-a', r)
  check('clave corta -> 400', (await accept(adminUrl, { fullName: 'Admin', password: 'corta' })).status === 400)
  check('sin nombre -> 400', (await accept(adminUrl, { password: P })).status === 400)
  r = await accept(adminUrl, { fullName: 'Ana Admin', password: P })
  const admin = r.body
  check('acepta: rol y cookie', r.status === 201 && admin.organization.role === 'admin' && /gx_session=.*HttpOnly/.test(r.cookie), r)
  check('el empleado tiene un solo negocio', (await call('GET', '/auth/organizations', null, { token: admin.token })).body.organizations.length === 1)
  check('link usado -> 400', (await accept(adminUrl, { fullName: 'Otro', password: P })).body.code === 'invalid_link')
  check('ya es miembro -> 409', (await invite(A.token, 'admin@qa.test', 'viewer')).status === 409)
  check('admin no invita admin -> 403', (await invite(admin.token, 'x@qa.test', 'admin')).status === 403)
  check('no se invita owner -> 400', (await invite(A.token, 'x@qa.test', 'owner')).status === 400)
  check('alta directa eliminada -> 404', (await call('POST', '/organization/members', { email: 'org-b@qa.test', role: 'viewer' }, { token: A.token })).status === 404)

  const web = await call('POST', '/organization/invitations', { email: 'web@qa.test', role: 'viewer' }, { token: A.token })
  r = await accept(web.body.url, { fullName: 'Web', password: P }, { headers: { 'X-Gastronexo-Client': 'web' } })
  check('al navegador no se le devuelve el JWT', r.status === 201 && r.body.token === undefined && Boolean(r.cookie), r)

  const op1 = await invite(admin.token, 'oper@qa.test', 'operator')
  const op2 = await invite(admin.token, 'oper@qa.test', 'operator')
  check('renovar invalida el link anterior', (await call('POST', '/auth/invitations/preview', { token: tok(op1.body.url) })).status === 400)
  const oper = (await accept(op2.body.url, { fullName: 'Omar Operador', password: P })).body
  check('link renovado funciona', oper.organization?.role === 'operator', oper)
  check('operador no ve invitaciones -> 403', (await call('GET', '/organization/invitations', null, { token: oper.token })).status === 403)
  check('operador no invita -> 403', (await invite(oper.token, 'y@qa.test', 'viewer')).status === 403)

  const pendAdmin = await invite(A.token, 'pend@qa.test', 'admin')
  check('admin no pisa invitacion de admin -> 403', (await invite(admin.token, 'pend@qa.test', 'viewer')).status === 403)
  const del = (id, token) => call('DELETE', `/organization/invitations/${id}`, null, { token })
  check('admin no cancela invitacion de admin -> 403', (await del(pendAdmin.body.invitation.id, admin.token)).status === 403)
  check('403 no la borro', (await call('POST', '/auth/invitations/preview', { token: tok(pendAdmin.body.url) })).status === 200)
  check('otro negocio no la cancela -> 404', (await del(pendAdmin.body.invitation.id, B.token)).status === 404)
  r = await call('GET', '/organization/invitations', null, { token: admin.token })
  check('lista con canManage y sin hash', r.body.invitations.length === 1 && r.body.invitations[0].canManage === false && !('token_hash' in r.body.invitations[0]) && !('tokenHash' in r.body.invitations[0]), r)
  check('owner cancela -> 204', (await del(pendAdmin.body.invitation.id, A.token)).status === 204)
  check('cancelada -> 400', (await accept(pendAdmin.body.url, { fullName: 'Pend', password: P })).status === 400)

  const exp = await invite(A.token, 'venc@qa.test', 'viewer')
  sql(`UPDATE organization_invitations SET expires_at = NOW() - INTERVAL '1 minute' WHERE email='venc@qa.test'`)
  check('vencida -> 400', (await accept(exp.body.url, { fullName: 'Venc', password: P })).status === 400)
  r = await call('GET', '/organization/invitations', null, { token: A.token })
  check('figura como vencida', r.body.invitations.find((i) => i.email === 'venc@qa.test')?.isExpired === true, r)

  const race = await invite(A.token, 'race@qa.test', 'viewer')
  const races = await Promise.all(Array.from({ length: 8 }, () => accept(race.body.url, { fullName: 'Race', password: P })))
  check('8 usos simultaneos: 1x201, sin 500', races.filter((x) => x.status === 201).length === 1 && races.every((x) => [201, 400, 401, 409].includes(x.status)), races.map((x) => x.status))

  // --- links de contrasena del negocio ---
  const link = (id, token) => call('POST', `/organization/members/${id}/password-link`, null, { token })
  const reset = (url, password, opt) => call('POST', '/auth/password/reset', { token: tok(url), password }, opt)
  check('admin no resetea owner -> 403', (await link(A.user.id, admin.token)).status === 403)
  check('admin no se resetea a si mismo -> 403', (await link(admin.user.id, admin.token)).status === 403)
  check('owner no se resetea por link -> 403', (await link(A.user.id, A.token)).status === 403)
  check('operador no resetea -> 403', (await link(admin.user.id, oper.token)).status === 403)
  check('otro negocio -> 404', (await link(oper.user.id, B.token)).status === 404)
  const l1 = await link(oper.user.id, admin.token), l2 = await link(oper.user.id, admin.token)
  check('admin genera link a operador', l2.status === 201 && /\/restablecer#/.test(l2.body.url), l2)
  check('el link nuevo reemplaza al anterior', (await reset(l1.body.url, 'clave-nueva-22')).status === 400)
  check('clave corta -> 400 y no gasta el link', (await reset(l2.body.url, 'corta')).status === 400)
  check('restablece -> 204', (await reset(l2.body.url, 'clave-nueva-22')).status === 204)
  check('link de un solo uso', (await reset(l2.body.url, 'clave-nueva-33')).status === 400)
  check('sesion anterior cerrada (/me)', (await me(oper.token)).status === 401)
  check('sesion anterior cerrada (/organizations)', (await call('GET', '/auth/organizations', null, { token: oper.token })).status === 401)
  check('sesion anterior cerrada (switch)', (await call('POST', '/auth/switch-organization', { organizationId: A.organization.id }, { token: oper.token })).status === 401)
  check('clave vieja no entra', (await login('oper@qa.test', P)).status === 401)
  r = await login('oper@qa.test', 'clave-nueva-22')
  check('clave nueva entra', r.status === 200 && (await me(r.body.token)).status === 200, r)

  // --- cuenta existente y dos negocios ---
  const preLink = await link(oper.user.id, A.token)
  const invB = await invite(B.token, 'oper@qa.test', 'viewer')
  check('vista previa: ya tiene cuenta', (await call('POST', '/auth/invitations/preview', { token: tok(invB.body.url) })).body.hasAccount === true)
  check('clave incorrecta -> 401', (await accept(invB.body.url, { password: 'no-es-la-clave' })).status === 401)
  r = await accept(invB.body.url, { password: 'clave-nueva-22' })
  check('cuenta existente se suma', r.status === 201 && r.body.organization.slug === 'org-b', r)
  r = await call('POST', '/auth/switch-organization', { organizationId: A.organization.id }, { token: r.body.token })
  check('cambiar de negocio sigue andando', r.status === 200 && (await me(r.body.token)).status === 200, r)
  check('link previo ya no sirve tras sumarse a otro negocio', (await reset(preLink.body.url, 'clave-robada-1')).status === 400)
  check('la clave no cambio', (await login('oper@qa.test', 'clave-nueva-22')).status === 200)
  check('con dos negocios -> 409', (await link(oper.user.id, A.token)).status === 409)
  r = await call('GET', '/organization/members', null, { token: A.token })
  const can = Object.fromEntries(r.body.members.map((m) => [m.email, m.actions.canResetPassword]))
  check('canResetPassword correcto', can['admin@qa.test'] === true && can['oper@qa.test'] === false && can['org-a@qa.test'] === false, can)

  // Fuerza bruta contra una cuenta ajena a traves de una invitacion.
  const bf = await invite(B.token, 'org-a@qa.test', 'viewer')
  const codes = []
  for (let i = 0; i < 11; i++) codes.push((await accept(bf.body.url, { password: `intento-${i}` }, { ip: '10.9.9.9' })).status)
  check('fuerza bruta por invitacion: 10x401 y 429', codes.slice(0, 10).every((c) => c === 401) && codes[10] === 429, codes)

  // --- links anulados al cambiar permisos ---
  const back = await invite(admin.token, 'puerta@qa.test', 'operator')
  const webId = sql(`SELECT id FROM users WHERE email='web@qa.test'`)
  const backReset = await link(webId, admin.token)
  r = await call('PATCH', `/organization/members/${admin.user.id}`, { role: 'viewer' }, { token: A.token })
  check('owner degrada al admin', r.status === 200, r)
  check('se anulan sus invitaciones', (await accept(back.body.url, { fullName: 'Puerta', password: P })).status === 400)
  check('se anulan sus links de clave', (await reset(backReset.body.url, 'clave-nueva-44')).status === 400)
  const toAdmin = await link(admin.user.id, A.token)
  check('sacar a la persona -> 204', (await call('DELETE', `/organization/members/${admin.user.id}`, null, { token: A.token })).status === 204)
  check('y se anula el link hacia su cuenta', (await reset(toAdmin.body.url, 'clave-nueva-55')).status === 400)

  // --- cambio de clave propio ---
  const s1 = (await login('org-a@qa.test', P)).body.token, s2 = (await login('org-a@qa.test', P)).body.token
  const change = (currentPassword, newPassword, token) => call('POST', '/auth/password/change', { currentPassword, newPassword }, { token })
  check('cambio sin sesion -> 401', (await change(P, 'clave-cambiada-1')).status === 401)
  check('clave actual incorrecta -> 400', (await change('mala-mala-mala', 'clave-cambiada-1', s1)).body.code === 'wrong_password')
  r = await change(P, 'clave-cambiada-1', s1)
  check('cambia y la sesion actual sigue', r.status === 200 && (await me(r.body.token)).status === 200, r)
  check('las otras sesiones se cierran', (await me(s2)).status === 401 && (await me(s1)).status === 401)

  // --- olvide mi clave ---
  const forgot = (email, ip) => call('POST', '/auth/password/forgot', { email }, { ip })
  const known = await forgot('org-a@qa.test'), unknown = await forgot('nadie@qa.test')
  check('misma respuesta exista o no la cuenta', known.status === 202 && unknown.status === 202 && JSON.stringify(known.body) === JSON.stringify(unknown.body), { known, unknown })
  await sleep(700)
  check('un solo email, a la cuenta real', mails.length === 1 && mails[0].to[0] === 'org-a@qa.test', mails.length)
  for (let i = 0; i < 4; i++) await forgot('org-a@qa.test')
  await sleep(900)
  check('tope de 3 emails por cuenta y hora (desde IP distintas)', mails.length === 3, mails.length)
  const mailUrl = mails[0].text.match(/https:\S+/)[0]
  check('link del email restablece', (await reset(mailUrl, 'clave-por-email-1')).status === 204)
  check('y entra con la clave nueva', (await login('org-a@qa.test', 'clave-por-email-1')).status === 200)
  check('usar uno anula los demas', (await reset(mails[1].text.match(/https:\S+/)[0], 'clave-por-email-2')).status === 400)

  // --- comando del servidor ---
  const cli = execFileSync('node', ['dist/cli/password-link.js', 'ORG-B@qa.test'], { cwd: backend, env, encoding: 'utf8' })
  check('comando del servidor: el link restablece', (await reset(cli.match(/https:\S+/)[0], 'clave-por-cli-1')).status === 204, cli)
  let cliCode = 0
  try { execFileSync('node', ['dist/cli/password-link.js', 'nadie@qa.test'], { cwd: backend, env, stdio: 'pipe' }) } catch (e) { cliCode = e.status }
  check('comando con email inexistente: codigo 1', cliCode === 1, cliCode)

  const secrets = [adminUrl, l2.body.url, mailUrl].map(tok)
  check('ningun token en los logs de la API', secrets.every((s) => !log.includes(s)))
  check('sin errores 500 en los logs', !log.includes('"statusCode":500') && !log.includes('"level":50'), log.split('\n').filter((l) => l.includes('"level":50')).slice(0, 3))
} catch (error) {
  failed++
  console.error('ERROR', error)
} finally {
  api?.kill()
  mailServer.close()
  await sleep(300)
  sql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`, 'postgres')
}
console.log(`\n${passed} OK, ${failed} FAIL`)
process.exit(failed ? 1 : 0)
