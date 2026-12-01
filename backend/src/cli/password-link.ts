// Mision 9.2: genera un link para restablecer una contrasena desde el servidor. Es la salida
// cuando el unico dueno olvido su clave y el email no esta configurado.
//   npm run auth:password-link -- persona@negocio.com        (desarrollo)
//   npm run auth:password-link:prod -- persona@negocio.com   (consola del componente api)
import { pool, readinessPool } from '../db/pool.js'
import { withTransaction } from '../db/transaction.js'
import { createPasswordResetLink, SELF_RESET_HOURS } from '../modules/auth/account-access.service.js'

async function main() {
  const email = process.argv[2]?.trim().toLowerCase()
  if (!email) throw new Error('Falta el email. Uso: npm run auth:password-link -- persona@negocio.com')

  const link = await withTransaction(async (client) => {
    const user = await client.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])
    if (!user.rows[0]) throw new Error('No hay una cuenta con ese email.')
    return createPasswordResetLink(client, user.rows[0].id, SELF_RESET_HOURS)
  })
  console.info(`Link de un solo uso (vence en 1 hora):\n${link.url}`)
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(() => Promise.all([pool.end(), readinessPool.end()]))
