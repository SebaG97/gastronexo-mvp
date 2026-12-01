// Mision 9.2: links de un solo uso para invitaciones y recuperacion de contrasena.
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { config } from '../../config.js'
import { withTransaction, type DbClient } from '../../db/transaction.js'
import { isEmailAvailable, sendEmail } from '../notifications/channels.js'

export const INVITATION_DAYS = 7
export const MANAGED_RESET_HOURS = 24
export const SELF_RESET_HOURS = 1
const MAX_EMAIL_RESETS_PER_HOUR = 3

export const newPasswordSchema = z.string().min(10).max(128)

export const hashLinkToken = (token: string) => createHash('sha256').update(token).digest('hex')

export function createLinkToken() {
  const token = randomBytes(32).toString('base64url')
  return { token, tokenHash: hashLinkToken(token) }
}

/** El token va despues del #: el navegador no lo manda al servidor ni queda en sus logs. */
export function buildAccessLink(page: 'invitacion' | 'restablecer', token: string) {
  const base = (config.PUBLIC_APP_URL ?? config.FRONTEND_ORIGIN).replace(/\/+$/, '')
  return `${base}/${page}#${token}`
}

export async function createPasswordResetLink(
  client: DbClient,
  userId: string,
  hours: number,
  issuer?: { organizationId: string; userId: string },
) {
  const { token, tokenHash } = createLinkToken()
  // Limpia los vencidos hace mas de un dia. Un link nuevo del negocio reemplaza al anterior.
  await client.query(
    `DELETE FROM password_reset_tokens
     WHERE user_id = $1
       AND (expires_at < NOW() - INTERVAL '1 day' OR organization_id = $2::uuid)`,
    [userId, issuer?.organizationId ?? null],
  )
  const result = await client.query<{ expiresAt: Date }>(
    `INSERT INTO password_reset_tokens (user_id, token_hash, organization_id, issued_by, expires_at)
     VALUES ($1, $2, $3, $4, NOW() + make_interval(hours => $5))
     RETURNING expires_at AS "expiresAt"`,
    [userId, tokenHash, issuer?.organizationId ?? null, issuer?.userId ?? null, hours],
  )
  return { url: buildAccessLink('restablecer', token), expiresAt: result.rows[0].expiresAt }
}

/** Manda el link por email si la cuenta existe. Quien llama no espera el resultado. */
export async function sendPasswordResetEmail(email: string) {
  if (!isEmailAvailable()) return

  const url = await withTransaction(async (client) => {
    const userResult = await client.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1 FOR NO KEY UPDATE',
      [email],
    )
    const user = userResult.rows[0]
    if (!user) return null

    // Tope por cuenta, aunque los pedidos lleguen desde muchas IP: evita llenarle la casilla.
    const recent = await client.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM password_reset_tokens
       WHERE user_id = $1
         AND organization_id IS NULL
         AND created_at > NOW() - INTERVAL '1 hour'`,
      [user.id],
    )
    if (recent.rows[0].count >= MAX_EMAIL_RESETS_PER_HOUR) return null

    return (await createPasswordResetLink(client, user.id, SELF_RESET_HOURS)).url
  })
  if (!url) return

  await sendEmail(
    [email],
    'Restablecer tu contraseña de Gastronexo',
    `Para elegir una contraseña nueva, abrí este link (vence en 1 hora):\n\n${url}\n\nSi no lo pediste, ignorá este mensaje: tu contraseña no cambia.`,
    `<p>Para elegir una contraseña nueva, abrí este link (vence en 1 hora):</p><p><a href="${url}">Elegir contraseña nueva</a></p><p>Si no lo pediste, ignorá este mensaje: tu contraseña no cambia.</p>`,
  )
}
