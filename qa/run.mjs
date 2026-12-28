// npm run qa: compila y corre las pruebas de punta a punta (mision 9.6).
//   npm run qa                 todas
//   npm run qa -- regresion    solo las que contienen ese texto en el nombre
// Cada prueba crea su propia base (gastronexo_qa* / gastronexo_ui*) en el PostgreSQL local y la
// borra al terminar. La base de desarrollo no se toca.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BACKEND, FRONTEND, ROOT, bold, capture, ensurePostgres, fail, isWindows, ok, run, step } from '../scripts/lib.mjs'

const QA = join(ROOT, 'qa')
const suites = ['accesos-api', 'accesos-web', 'nuevo-pedido', 'comanda-duplicados-fechas', 'regresion']
const filter = process.argv[2]
const selected = filter ? suites.filter((name) => name.includes(filter)) : suites
if (selected.length === 0) fail(`Ninguna prueba coincide con "${filter}".`, `Disponibles: ${suites.join(', ')}`)

for (const directory of [BACKEND, FRONTEND]) {
  if (!existsSync(join(directory, 'node_modules'))) fail('El entorno no está preparado.', 'Corré primero: npm run setup')
}
await ensurePostgres()

// Tambien se reinstala si una version nueva de qa/ suma o actualiza dependencias.
const { devDependencies } = JSON.parse(readFileSync(join(QA, 'package.json'), 'utf8'))
const isInstalled = ([name, version]) => {
  const manifest = join(QA, 'node_modules', name, 'package.json')
  return existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).version === version
}
if (!Object.entries(devDependencies).every(isInstalled)) {
  step('Instalando las dependencias de las pruebas')
  if (run('npm', ['ci'], { cwd: QA }) !== 0) fail('No se pudieron instalar las dependencias de las pruebas.')
}
const playwright = createRequire(join(QA, 'package.json')).resolve('playwright')
const { chromium } = createRequire(import.meta.url)(playwright)
if (!existsSync(chromium.executablePath())) {
  step('Descargando Chromium (solo la primera vez)')
  if (run('npx', ['playwright', 'install', 'chromium'], { cwd: QA }) !== 0) fail('No se pudo descargar Chromium.')
}

const output = mkdtempSync(join(tmpdir(), 'gastronexo-qa-'))
const dist = join(output, 'dist')

step('Compilando')
if (run('npm', ['run', 'build'], { cwd: BACKEND }) !== 0) fail('No compila la API.')
if (run('npx', ['tsc', '-b'], { cwd: FRONTEND }) !== 0) fail('No compila la consola.')
// VITE_API_URL vacia: web y API en el mismo origen, como en produccion (frontend/.env apunta a
// localhost:3000). Va a una carpeta temporal para no pisar frontend/dist.
const web = capture('npx', ['vite', 'build', '--outDir', isWindows ? `"${dist}"` : dist, '--emptyOutDir'], {
  cwd: FRONTEND,
  env: { ...process.env, VITE_API_URL: '' },
})
if (web.status !== 0) fail('No compila la web.', web.stderr)
ok('API y web listas')

// Sin credenciales reales: las pruebas nunca mandan avisos ni suben archivos a otros servicios.
const env = {
  ...process.env,
  RESEND_API_KEY: '',
  EMAIL_FROM: '',
  TELEGRAM_BOT_TOKEN: '',
  MEDIA_STORAGE: 'local',
  UPLOADS_DIR: join(output, 'uploads'),
}

const failed = []
for (const name of selected) {
  step(name)
  const result = spawnSync(process.execPath, [join(QA, `${name}.mjs`), ROOT, playwright, dist, output], {
    stdio: 'inherit',
    env,
  })
  if (result.status !== 0) failed.push(name)
}

console.log(`\n${bold('Resultado')}: ${selected.length - failed.length} de ${selected.length} pruebas OK`)
console.log(`Capturas: ${output}`)
if (failed.length) fail(`Fallaron: ${failed.join(', ')}`)
