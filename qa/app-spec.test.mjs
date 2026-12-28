// Validate the actual App Platform template against the backend's runtime configuration.
// Never load backend/.env. Bindable variables and blank secrets are simulated, not live credentials.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'

const spec = parse(readFileSync(new URL('../.do/app.yaml', import.meta.url), 'utf8'))
const configUrl = new URL('../backend/src/config.ts', import.meta.url).href
const bindings = {
  '${db.DATABASE_URL}': 'postgresql://preflight:preflight@localhost:5432/preflight?sslmode=require',
  '${db.CA_CERT}': '-----BEGIN CERTIFICATE-----\npreflight-only-not-a-certificate\n-----END CERTIFICATE-----',
  '${APP_URL}': 'https://gastronexo.example.invalid',
}
const requiredSecrets = new Set(['JWT_SECRET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])
const placeholders = {
  S3_BUCKET: 'gastronexo-preflight',
  S3_PUBLIC_BASE_URL: 'https://gastronexo-preflight.example.invalid',
}

function runtimeEnv(component) {
  const entries = new Map()
  // Component envs override app-level envs.
  for (const variable of [...(spec.envs ?? []), ...(component.envs ?? [])]) {
    if (variable.type === 'SECRET' || requiredSecrets.has(variable.key)) {
      assert.equal(variable.type, 'SECRET', variable.key + ' must use SECRET')
      assert.equal(variable.scope, 'RUN_TIME', variable.key + ' must be available only at runtime')
      assert.ok(!variable.value, variable.key + ' must not contain a credential in the public template')
    }
    if (variable.scope === 'BUILD_TIME') continue
    entries.set(variable.key, variable)
  }
  const env = {}
  // Minimal OS environment for child processes, without credentials or dotenv overrides.
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  for (const [key, variable] of entries) {
    if (requiredSecrets.has(key)) {
      assert.equal(variable.type, 'SECRET', key + ' must use SECRET')
      assert.ok(!variable.value, key + ' must not contain a credential in the public template')
      env[key] = randomBytes(48).toString('base64url')
    } else if (variable.value !== undefined && variable.value !== '') {
      const value = String(variable.value)
      const simulated = bindings[value]
      assert.ok(simulated || !value.includes('${'), 'Unknown runtime binding: ' + key)
      env[key] = simulated ?? value
    } else if (placeholders[key]) env[key] = placeholders[key]
  }
  // App Platform injects PORT from http_port in the service runtime.
  if (component.http_port) env.PORT = String(component.http_port)
  return env
}

function verifyRuntime(component) {
  assert.ok(component, 'Missing component')
  const env = runtimeEnv(component)
  assert.equal(env.NODE_ENV, 'production')
  assert.ok(env.DATABASE_CA_CERT, 'TLS CA is required in production template')
  // The source imports dotenv, so run in an empty directory: local .env cannot mask missing spec vars.
  const cwd = mkdtempSync(join(tmpdir(), 'gastronexo-app-spec-'))
  try {
    const child = spawnSync(process.execPath, [
      '--experimental-strip-types', '--input-type=module', '--eval',
      'await import(' + JSON.stringify(configUrl) + ')',
    ], { cwd, env, encoding: 'utf8', timeout: 15000 })
    assert.ifError(child.error)
    assert.equal(child.status, 0, component.name + ' cannot start with template runtime env:\n' + child.stderr)
  } finally {
    rmdirSync(cwd)
  }
  return env
}

test('the pre-deploy migration job has a complete runtime configuration without local .env', () => {
  const job = spec.jobs?.find((item) => item.name === 'migrate')
  assert.equal(job?.kind, 'PRE_DEPLOY')
  assert.equal(job?.run_command, 'npm run db:migrate:prod')
  const env = verifyRuntime(job)
  assert.equal(env.NOTIFICATIONS_WORKER_ENABLED, 'false')
  assert.equal(env.MEDIA_STORAGE, undefined, 'migration must not depend on Spaces')
})

test('the API receives required production settings, with simulated Space credentials and URL', () => {
  const api = spec.services?.find((item) => item.name === 'api')
  const env = verifyRuntime(api)
  assert.equal(env.MEDIA_STORAGE, 's3')
  assert.equal(env.PORT, String(api.http_port))
  assert.equal(api.health_check?.http_path, '/health')
  assert.equal(api.instance_count, 1)
  assert.ok(spec.ingress?.rules?.some((rule) =>
    rule.match?.path?.prefix === '/api' && rule.component?.name === 'api' && rule.component?.preserve_path_prefix
  ), 'The API ingress must preserve its /api prefix')
})
