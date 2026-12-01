// Mision 9.2: aceptar invitaciones y recuperar o cambiar la contrasena.
// Los tokens viajan en el cuerpo, nunca en la URL, para que no queden en los logs.
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { config } from '../../config.js'
import { getDatabaseErrorCode } from '../../db/errors.js'
import { pool } from '../../db/pool.js'
import { abortTransaction, withTransaction } from '../../db/transaction.js'
import { getOrganizationAccess, getRoleCapabilities } from '../../security/authorization.js'
import { getClientIp } from '../../security/client-ip.js'
import { clearSessionCookie, setSessionCookie, tokenForBody } from '../../security/session-cookie.js'
import { isEmailAvailable } from '../notifications/channels.js'
import { hashLinkToken, newPasswordSchema, sendPasswordResetEmail } from './account-access.service.js'
import type { MembershipRole } from './auth.types.js'
import { createToken } from './session.js'

const INVALID_INVITATION = {
  message: 'Esta invitación ya se usó, venció o fue cancelada. Pedí una nueva.',
  code: 'invalid_link',
}
const INVALID_RESET = { message: 'Este link ya se usó o venció. Pedí uno nuevo.', code: 'invalid_link' }

const linkTokenSchema = z.string().min(20).max(200)
const fullNameSchema = z.string().trim().min(2).max(120)
const previewSchema = z.object({ token: linkTokenSchema })
const acceptSchema = z.object({
  token: linkTokenSchema,
  fullName: fullNameSchema.optional(),
  // Con una cuenta existente es la contrasena actual: el minimo se exige solo al crear una.
  password: z.string().min(1).max(128),
})
const newAccountSchema = z.object({ fullName: fullNameSchema, password: newPasswordSchema })
const forgotSchema = z.object({
  email: z.string().trim().email().max(320).transform((value) => value.toLowerCase()),
})
const resetSchema = z.object({ token: linkTokenSchema, password: newPasswordSchema })
const changeSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: newPasswordSchema })

type InvitationRow = {
  organizationId: string
  organizationName: string
  organizationSlug: string
  email: string
  role: MembershipRole
}

type AccountRow = { id: string; email: string; fullName: string; sessionVersion: number }

async function findInvitation(tokenHash: string) {
  const result = await pool.query<InvitationRow>(
    `SELECT i.organization_id AS "organizationId", o.name AS "organizationName",
            o.slug AS "organizationSlug", i.email, i.role
     FROM organization_invitations i
     JOIN organizations o ON o.id = i.organization_id
     WHERE i.token_hash = $1
       AND i.expires_at > NOW()`,
    [tokenHash],
  )
  return result.rows[0]
}

async function findAccount(email: string) {
  const result = await pool.query<AccountRow & { passwordHash: string }>(
    `SELECT id, email, full_name AS "fullName", session_version AS "sessionVersion",
            password_hash AS "passwordHash"
     FROM users
     WHERE email = $1`,
    [email],
  )
  return result.rows.at(0)
}

const noStore = (reply: FastifyReply) => reply.header('Cache-Control', 'no-store')

export const accountAccessRoutes: FastifyPluginAsync = async (app) => {
  await app.register(rateLimit, { global: false, keyGenerator: getClientIp })

  // Las rutas que reciben una contrasena usan el mismo tope que el login, por IP. Sin esto,
  // invitar a un email ajeno serviria para probar su contrasena sin pasar por el limite del login.
  const passwordLimit = {
    rateLimit: {
      max: config.AUTH_LOGIN_MAX_ATTEMPTS,
      timeWindow: config.AUTH_LOGIN_WINDOW_MINUTES * 60_000,
    },
  }

  app.post(
    '/invitations/preview',
    { config: { rateLimit: { max: 60, timeWindow: 15 * 60_000 } } },
    async (request, reply) => {
      const { token } = previewSchema.parse(request.body)
      noStore(reply)
      const invitation = await findInvitation(hashLinkToken(token))
      if (!invitation) return reply.code(400).send(INVALID_INVITATION)

      return {
        organizationName: invitation.organizationName,
        email: invitation.email,
        role: invitation.role,
        hasAccount: Boolean(await findAccount(invitation.email)),
      }
    },
  )

  app.post('/invitations/accept', { config: passwordLimit }, async (request, reply) => {
    const input = acceptSchema.parse(request.body)
    const tokenHash = hashLinkToken(input.token)
    const found = await findInvitation(tokenHash)
    if (!found) return reply.code(400).send(INVALID_INVITATION)

    // bcrypt corre antes de abrir la transaccion: no retiene una conexion del pool.
    const account = await findAccount(found.email)
    let newAccount: { fullName: string; passwordHash: string } | null = null
    if (account) {
      if (!(await bcrypt.compare(input.password, account.passwordHash))) {
        return reply.code(401).send({ message: 'La contraseña no es correcta.' })
      }
    } else {
      const { fullName, password } = newAccountSchema.parse(input)
      newAccount = { fullName, passwordHash: await bcrypt.hash(password, 12) }
    }

    const { user, role } = await withTransaction(async (client) => {
      // Mismo bloqueo que los cambios de miembros: organizacion -> usuario -> link.
      await client.query('SELECT 1 FROM organizations WHERE id = $1 FOR NO KEY UPDATE', [found.organizationId])

      const userResult = newAccount
        ? await client.query<AccountRow>(
            `INSERT INTO users (email, password_hash, full_name)
             VALUES ($1, $2, $3)
             RETURNING id, email, full_name AS "fullName", session_version AS "sessionVersion"`,
            [found.email, newAccount.passwordHash, newAccount.fullName],
          )
        : await client.query<AccountRow>(
            `SELECT id, email, full_name AS "fullName", session_version AS "sessionVersion"
             FROM users
             WHERE email = $1
             FOR NO KEY UPDATE`,
            [found.email],
          )
      const user = userResult.rows[0]
      if (account && user?.sessionVersion !== account.sessionVersion) {
        abortTransaction(409, { message: 'La contraseña cambió recién. Intentá de nuevo.' })
      }

      const used = await client.query<{ role: MembershipRole }>(
        `DELETE FROM organization_invitations
         WHERE token_hash = $1 AND expires_at > NOW()
         RETURNING role`,
        [tokenHash],
      )
      if (!used.rowCount) abortTransaction(400, INVALID_INVITATION)

      const membership = await client.query(
        `INSERT INTO memberships (user_id, organization_id, role)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [user.id, found.organizationId, used.rows[0].role],
      )
      if (!membership.rowCount) {
        abortTransaction(409, { message: 'Ya sos parte de este negocio. Ingresá con tu cuenta.' })
      }

      return { user, role: used.rows[0].role }
    }).catch((error: unknown) => {
      // Dos altas simultaneas con el mismo email: la base garantiza que quede una sola cuenta.
      if (getDatabaseErrorCode(error) === '23505') {
        abortTransaction(409, { message: 'Ya hay una cuenta con ese email. Recargá la página para usarla.' })
      }
      throw error
    })

    const token = createToken(app, user, { organizationId: found.organizationId, role })
    setSessionCookie(reply, token)
    return noStore(reply)
      .code(201)
      .send({
        token: tokenForBody(request, token),
        user: { id: user.id, email: user.email, fullName: user.fullName },
        organization: {
          id: found.organizationId,
          name: found.organizationName,
          slug: found.organizationSlug,
          role,
          capabilities: getRoleCapabilities(role),
        },
      })
  })

  // La respuesta es igual exista o no la cuenta, y no espera a la base ni al email: ni el
  // contenido ni el tiempo revelan que emails estan registrados.
  app.post(
    '/password/forgot',
    { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const { email } = forgotSchema.parse(request.body)
      void sendPasswordResetEmail(email).catch((error: unknown) => {
        app.log.warn(
          { reason: error instanceof Error ? error.message : 'desconocido' },
          'No se pudo enviar el email para restablecer la contraseña.',
        )
      })
      return reply.code(202).send({ emailAvailable: isEmailAvailable() })
    },
  )

  app.post('/password/reset', { config: passwordLimit }, async (request, reply) => {
    const input = resetSchema.parse(request.body)
    const tokenHash = hashLinkToken(input.token)
    const found = await pool.query<{ userId: string; organizationId: string | null }>(
      `SELECT user_id AS "userId", organization_id AS "organizationId"
       FROM password_reset_tokens
       WHERE token_hash = $1 AND expires_at > NOW()`,
      [tokenHash],
    )
    const reset = found.rows.at(0)
    if (!reset) return reply.code(400).send(INVALID_RESET)

    const passwordHash = await bcrypt.hash(input.password, 12)

    await withTransaction(async (client) => {
      if (reset.organizationId) {
        await client.query('SELECT 1 FROM organizations WHERE id = $1 FOR NO KEY UPDATE', [reset.organizationId])
      }
      await client.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [reset.userId])
      const used = await client.query(
        'DELETE FROM password_reset_tokens WHERE token_hash = $1 AND expires_at > NOW()',
        [tokenHash],
      )
      if (!used.rowCount) abortTransaction(400, INVALID_RESET)

      // Se vuelve a comprobar al usarlo: si despues de generarlo la persona se sumo a otro
      // negocio, quien lo genero no puede entrar a los datos de ese otro negocio.
      if (reset.organizationId) {
        const memberships = await client.query<{ organizationId: string }>(
          'SELECT organization_id AS "organizationId" FROM memberships WHERE user_id = $1',
          [reset.userId],
        )
        if (memberships.rows.length !== 1 || memberships.rows[0].organizationId !== reset.organizationId) {
          abortTransaction(400, INVALID_RESET)
        }
      }

      await client.query(
        `UPDATE users
         SET password_hash = $2, session_version = session_version + 1, updated_at = NOW()
         WHERE id = $1`,
        [reset.userId, passwordHash],
      )
      await client.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [reset.userId])
    })

    clearSessionCookie(reply)
    return reply.code(204).send()
  })

  app.post('/password/change', { config: passwordLimit }, async (request, reply) => {
    const access = await getOrganizationAccess(request, reply)
    if (!access) return

    const input = changeSchema.parse(request.body)
    const account = await findAccount(access.user.email)
    // 400 y no 401: la sesion es valida, lo que esta mal es el dato ingresado.
    if (!account || !(await bcrypt.compare(input.currentPassword, account.passwordHash))) {
      return reply.code(400).send({ message: 'La contraseña actual no es correcta.', code: 'wrong_password' })
    }
    const passwordHash = await bcrypt.hash(input.newPassword, 12)

    const sessionVersion = await withTransaction(async (client) => {
      const updated = await client.query<{ sessionVersion: number }>(
        `UPDATE users
         SET password_hash = $2, session_version = session_version + 1, updated_at = NOW()
         WHERE id = $1 AND session_version = $3
         RETURNING session_version AS "sessionVersion"`,
        [account.id, passwordHash, account.sessionVersion],
      )
      if (!updated.rowCount) {
        abortTransaction(409, { message: 'La contraseña cambió recién. Volvé a ingresar.' })
      }
      await client.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [account.id])
      return updated.rows[0].sessionVersion
    })

    // Las demas sesiones se cierran; esta sigue con un token nuevo.
    const token = createToken(
      app,
      { id: account.id, sessionVersion },
      { organizationId: access.organization.id, role: access.role },
    )
    setSessionCookie(reply, token)
    return noStore(reply).send({ token: tokenForBody(request, token) })
  })
}
