import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { config } from '../../config.js'
import { pool } from '../../db/pool.js'
import type { MembershipRole } from './auth.types.js'

export function createToken(
  app: FastifyInstance,
  user: { id: string; sessionVersion: number },
  membership: { organizationId: string; role: MembershipRole },
) {
  return app.jwt.sign(
    {
      sub: user.id,
      organizationId: membership.organizationId,
      role: membership.role,
      sv: user.sessionVersion,
    },
    { expiresIn: config.JWT_EXPIRES_IN },
  )
}

/** Version de sesion del JWT. Los emitidos antes de la 9.2 no la traen y equivalen a 0. */
export const tokenSessionVersion = (request: FastifyRequest) => request.user.sv ?? 0

/** Valida el JWT y que no se haya cambiado la contrasena desde que se emitio. */
export async function verifySession(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify()
  } catch {
    reply.code(401).send({ message: 'Sesión inválida o expirada.' })
    return false
  }

  const result = await pool.query<{ sessionVersion: number }>(
    'SELECT session_version AS "sessionVersion" FROM users WHERE id = $1',
    [request.user.sub],
  )
  if (result.rows[0]?.sessionVersion !== tokenSessionVersion(request)) {
    reply.code(401).send({ message: 'Sesión inválida o expirada.' })
    return false
  }
  return true
}
