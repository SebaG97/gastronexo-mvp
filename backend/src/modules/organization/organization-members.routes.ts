import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { pool } from '../../db/pool.js'
import { abortTransaction, withTransaction, type DbClient } from '../../db/transaction.js'
import { requireOrganizationRole } from '../../security/authorization.js'
import {
  buildAccessLink,
  createLinkToken,
  createPasswordResetLink,
  INVITATION_DAYS,
  MANAGED_RESET_HOURS,
} from '../auth/account-access.service.js'
import type { MembershipRole } from '../auth/auth.types.js'

const FORBIDDEN_MESSAGE = 'No tenés permisos para realizar esta acción.'
const NOT_FOUND_MEMBER_MESSAGE = 'No se encontró el miembro solicitado.'
const LAST_OWNER_MESSAGE = 'No se puede modificar al último owner de la organización.'

const inviteSchema = z.object({
  email: z.string().trim().email().max(320).transform((value) => value.toLowerCase()),
  role: z.enum(['admin', 'operator', 'viewer']),
})

const invitationParamsSchema = z.object({
  invitationId: z.string().uuid(),
})

const updateMemberParamsSchema = z.object({
  userId: z.string().uuid(),
})

const updateMemberSchema = z.object({
  role: z.enum(['admin', 'operator', 'viewer']),
})

type MemberRow = {
  userId: string
  fullName: string
  email: string
  role: MembershipRole
  belongsToOtherOrganization: boolean
}

/** Invitar, cancelar una invitacion o generar un link de contrasena: solo hacia roles inferiores. */
function canActorManageAccess(actorRole: MembershipRole, targetRole: MembershipRole) {
  if (targetRole === 'owner') return false
  if (targetRole === 'admin') return actorRole === 'owner'
  return actorRole === 'owner' || actorRole === 'admin'
}

/**
 * Al cambiar el rol de alguien o sacarlo, se anulan los links que genero y los que otros
 * generaron para su cuenta: nadie conserva una entrada con permisos que ya no tiene.
 */
async function invalidateMemberLinks(client: DbClient, organizationId: string, userId: string) {
  await client.query('DELETE FROM organization_invitations WHERE organization_id = $1 AND invited_by = $2', [
    organizationId,
    userId,
  ])
  await client.query(
    'DELETE FROM password_reset_tokens WHERE organization_id = $1 AND (issued_by = $2 OR user_id = $2)',
    [organizationId, userId],
  )
}

function canActorManageAdminTransitions(
  actorRole: MembershipRole,
  currentRole: MembershipRole,
  nextRole: MembershipRole,
) {
  const touchesAdmin = currentRole === 'admin' || nextRole === 'admin'
  if (!touchesAdmin) {
    return true
  }

  return actorRole === 'owner'
}

function canActorUpdateMemberRole(
  actorRole: MembershipRole,
  currentRole: MembershipRole,
  nextRole: MembershipRole,
  ownerCount: number,
) {
  if (!canActorManageAdminTransitions(actorRole, currentRole, nextRole)) {
    return false
  }

  if (currentRole === 'owner') {
    if (actorRole !== 'owner') {
      return false
    }

    if (ownerCount <= 1) {
      return false
    }
  }

  return true
}

function canActorRevokeMember(
  actorRole: MembershipRole,
  targetRole: MembershipRole,
  isSelf: boolean,
  ownerCount: number,
) {
  if (isSelf && actorRole === 'owner') {
    return false
  }

  if (targetRole === 'owner' && ownerCount <= 1) {
    return false
  }

  if (targetRole === 'admin' && actorRole !== 'owner') {
    return false
  }

  if (targetRole === 'owner' && actorRole !== 'owner') {
    return false
  }

  return true
}

function getAssignableRolesForMember(
  actorRole: MembershipRole,
  currentRole: MembershipRole,
  ownerCount: number,
) {
  const assignableRoles: Array<'admin' | 'operator' | 'viewer'> = []

  for (const role of ['admin', 'operator', 'viewer'] as const) {
    if (role === currentRole) {
      continue
    }

    if (canActorUpdateMemberRole(actorRole, currentRole, role, ownerCount)) {
      assignableRoles.push(role)
    }
  }

  return assignableRoles
}

// Serializa los cambios de miembros de una organizacion (O1, mision 7.1): dos owners que se
// degradan o eliminan en paralelo ya no pueden dejarla sin owner. Bloquea la cabecera
// (organizations) primero, como el resto del orden canonico de 6.3, y relee el rol del actor
// dentro de la transaccion por si cambio desde el preHandler.
async function lockMembershipChanges(client: DbClient, organizationId: string, actorId: string) {
  await client.query('SELECT 1 FROM organizations WHERE id = $1 FOR NO KEY UPDATE', [organizationId])
  const actorResult = await client.query<{ role: MembershipRole }>(
    `SELECT role
     FROM memberships
     WHERE user_id = $1
       AND organization_id = $2`,
    [actorId, organizationId],
  )
  const actorRole = actorResult.rows[0]?.role
  if (actorRole !== 'owner' && actorRole !== 'admin') {
    abortTransaction(403, { message: FORBIDDEN_MESSAGE })
  }
  return actorRole
}

async function countOwnersInOrganization(client: DbClient, organizationId: string) {
  const ownerCountResult = await client.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM memberships
     WHERE organization_id = $1
       AND role = 'owner'`,
    [organizationId],
  )

  return Number(ownerCountResult.rows[0]?.count ?? '0')
}

export const organizationMembersRoutes: FastifyPluginAsync = async (app) => {
  app.get('/members', { preHandler: requireOrganizationRole('owner', 'admin') }, async (request) => {
    const organizationId = request.organizationAccess!.organization.id
    const actor = request.organizationAccess!.user
    const actorRole = request.organizationAccess!.role

    const [membersResult, ownerCount] = await Promise.all([
      pool.query<MemberRow>(
        `SELECT
          u.id AS "userId",
          u.full_name AS "fullName",
          u.email,
          m.role,
          EXISTS (
            SELECT 1
            FROM memberships other
            WHERE other.user_id = m.user_id
              AND other.organization_id <> m.organization_id
          ) AS "belongsToOtherOrganization"
         FROM memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = $1
         ORDER BY u.full_name ASC`,
        [organizationId],
      ),
      countOwnersInOrganization(pool, organizationId),
    ])

    return {
      members: membersResult.rows.map((member) => {
        const assignableRoles = getAssignableRolesForMember(actorRole, member.role, ownerCount)

        return {
          userId: member.userId,
          fullName: member.fullName,
          email: member.email,
          role: member.role,
          actions: {
            canChangeRole: assignableRoles.length > 0,
            assignableRoles,
            canResetPassword:
              !member.belongsToOtherOrganization && canActorManageAccess(actorRole, member.role),
            canRevoke: canActorRevokeMember(
              actorRole,
              member.role,
              member.userId === actor.id,
              ownerCount,
            ),
          },
        }
      }),
    }
  })

  // Mision 9.2: a un negocio se entra aceptando una invitacion. Antes se podia sumar cualquier
  // cuenta existente sin su consentimiento.
  app.get('/invitations', { preHandler: requireOrganizationRole('owner', 'admin') }, async (request) => {
    const { organization, role } = request.organizationAccess!
    const result = await pool.query<{
      id: string
      email: string
      role: MembershipRole
      expiresAt: Date
      isExpired: boolean
    }>(
      `SELECT id, email, role, expires_at AS "expiresAt", expires_at <= NOW() AS "isExpired"
       FROM organization_invitations
       WHERE organization_id = $1
       ORDER BY created_at DESC`,
      [organization.id],
    )
    return {
      invitations: result.rows.map((invitation) => ({
        ...invitation,
        canManage: canActorManageAccess(role, invitation.role),
      })),
    }
  })

  // Invitar de nuevo al mismo email renueva el link: el anterior deja de servir.
  app.post('/invitations', { preHandler: requireOrganizationRole('owner', 'admin') }, async (request, reply) => {
    const input = inviteSchema.parse(request.body)
    const organizationId = request.organizationAccess!.organization.id
    const actorId = request.organizationAccess!.user.id
    const { token, tokenHash } = createLinkToken()

    const invitation = await withTransaction(async (client) => {
      const actorRole = await lockMembershipChanges(client, organizationId, actorId)
      const existing = await client.query<{ role: MembershipRole }>(
        'SELECT role FROM organization_invitations WHERE organization_id = $1 AND email = $2',
        [organizationId, input.email],
      )
      if (
        !canActorManageAccess(actorRole, input.role) ||
        (existing.rowCount && !canActorManageAccess(actorRole, existing.rows[0].role))
      ) {
        abortTransaction(403, { message: FORBIDDEN_MESSAGE })
      }

      const member = await client.query(
        `SELECT 1
         FROM memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.organization_id = $1
           AND u.email = $2`,
        [organizationId, input.email],
      )
      if (member.rowCount) {
        abortTransaction(409, { message: 'Esa persona ya es parte del negocio.' })
      }

      const result = await client.query<{ id: string; email: string; role: MembershipRole; expiresAt: Date }>(
        `INSERT INTO organization_invitations
           (organization_id, email, role, token_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, NOW() + make_interval(days => $6))
         ON CONFLICT (organization_id, email) DO UPDATE
         SET role = EXCLUDED.role, token_hash = EXCLUDED.token_hash, invited_by = EXCLUDED.invited_by,
             created_at = NOW(), expires_at = EXCLUDED.expires_at
         RETURNING id, email, role, expires_at AS "expiresAt"`,
        [organizationId, input.email, input.role, tokenHash, actorId, INVITATION_DAYS],
      )
      return result.rows[0]
    })

    return reply
      .code(201)
      .header('Cache-Control', 'no-store')
      .send({ invitation, url: buildAccessLink('invitacion', token) })
  })

  app.delete(
    '/invitations/:invitationId',
    { preHandler: requireOrganizationRole('owner', 'admin') },
    async (request, reply) => {
      const { invitationId } = invitationParamsSchema.parse(request.params)
      const organizationId = request.organizationAccess!.organization.id
      const actorId = request.organizationAccess!.user.id

      await withTransaction(async (client) => {
        const actorRole = await lockMembershipChanges(client, organizationId, actorId)
        const deleted = await client.query<{ role: MembershipRole }>(
          'DELETE FROM organization_invitations WHERE id = $1 AND organization_id = $2 RETURNING role',
          [invitationId, organizationId],
        )
        if (!deleted.rowCount) {
          abortTransaction(404, { message: 'La invitación ya no está pendiente.' })
        }
        if (!canActorManageAccess(actorRole, deleted.rows[0].role)) {
          abortTransaction(403, { message: FORBIDDEN_MESSAGE })
        }
      })

      return reply.code(204).send()
    },
  )

  app.post(
    '/members/:userId/password-link',
    { preHandler: requireOrganizationRole('owner', 'admin') },
    async (request, reply) => {
      const { userId } = updateMemberParamsSchema.parse(request.params)
      const organizationId = request.organizationAccess!.organization.id
      const actorId = request.organizationAccess!.user.id

      const link = await withTransaction(async (client) => {
        const actorRole = await lockMembershipChanges(client, organizationId, actorId)
        await client.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId])
        const memberships = await client.query<{ organizationId: string; role: MembershipRole }>(
          'SELECT organization_id AS "organizationId", role FROM memberships WHERE user_id = $1',
          [userId],
        )
        const target = memberships.rows.find((membership) => membership.organizationId === organizationId)
        if (!target) {
          abortTransaction(404, { message: NOT_FOUND_MEMBER_MESSAGE })
        }
        if (!canActorManageAccess(actorRole, target.role)) {
          abortTransaction(403, { message: FORBIDDEN_MESSAGE })
        }
        // La cuenta es una sola para todos sus negocios: quien maneja uno no puede tomar los otros.
        if (memberships.rows.length > 1) {
          abortTransaction(409, {
            message: 'Esta cuenta también se usa en otro negocio: la persona tiene que recuperar su contraseña por email.',
          })
        }
        return createPasswordResetLink(client, userId, MANAGED_RESET_HOURS, { organizationId, userId: actorId })
      })

      return reply.code(201).header('Cache-Control', 'no-store').send(link)
    },
  )

  app.patch(
    '/members/:userId',
    { preHandler: requireOrganizationRole('owner', 'admin') },
    async (request) => {
      const params = updateMemberParamsSchema.parse(request.params)
      const input = updateMemberSchema.parse(request.body)
      const organizationId = request.organizationAccess!.organization.id
      const actorId = request.organizationAccess!.user.id

      return withTransaction(async (client) => {
        const actorRole = await lockMembershipChanges(client, organizationId, actorId)
        const targetMembershipResult = await client.query<{ role: MembershipRole }>(
          `SELECT role
           FROM memberships
           WHERE user_id = $1
             AND organization_id = $2
           FOR UPDATE`,
          [params.userId, organizationId],
        )

        const targetMembership = targetMembershipResult.rows[0]

        if (!targetMembership) {
          abortTransaction(404, { message: NOT_FOUND_MEMBER_MESSAGE })
        }

        const ownerCount = await countOwnersInOrganization(client, organizationId)

        if (
          !canActorUpdateMemberRole(actorRole, targetMembership.role, input.role, ownerCount)
        ) {
          if (targetMembership.role === 'owner' && ownerCount <= 1) {
            abortTransaction(409, { message: LAST_OWNER_MESSAGE })
          }

          abortTransaction(403, { message: FORBIDDEN_MESSAGE })
        }

        const updateResult = await client.query<{ role: MembershipRole }>(
          `UPDATE memberships
           SET role = $3
           WHERE user_id = $1
             AND organization_id = $2
           RETURNING role`,
          [params.userId, organizationId, input.role],
        )
        await invalidateMemberLinks(client, organizationId, params.userId)

        return {
          member: {
            userId: params.userId,
            role: updateResult.rows[0].role,
          },
        }
      })
    },
  )

  app.delete(
    '/members/:userId',
    { preHandler: requireOrganizationRole('owner', 'admin') },
    async (request, reply) => {
      const params = updateMemberParamsSchema.parse(request.params)
      const organizationId = request.organizationAccess!.organization.id
      const actorId = request.organizationAccess!.user.id

      await withTransaction(async (client) => {
        const actorRole = await lockMembershipChanges(client, organizationId, actorId)
        const targetMembershipResult = await client.query<{ role: MembershipRole }>(
          `SELECT role
           FROM memberships
           WHERE user_id = $1
             AND organization_id = $2
           FOR UPDATE`,
          [params.userId, organizationId],
        )

        const targetMembership = targetMembershipResult.rows[0]

        if (!targetMembership) {
          abortTransaction(404, { message: NOT_FOUND_MEMBER_MESSAGE })
        }

        const ownerCount = await countOwnersInOrganization(client, organizationId)
        const canRevoke = canActorRevokeMember(
          actorRole,
          targetMembership.role,
          params.userId === actorId,
          ownerCount,
        )

        if (!canRevoke) {
          if (targetMembership.role === 'owner' && ownerCount <= 1) {
            abortTransaction(409, { message: LAST_OWNER_MESSAGE })
          }

          abortTransaction(403, { message: FORBIDDEN_MESSAGE })
        }

        await client.query(
          `DELETE FROM memberships
           WHERE user_id = $1
             AND organization_id = $2`,
          [params.userId, organizationId],
        )
        await invalidateMemberLinks(client, organizationId, params.userId)
      })

      return reply.code(204).send()
    },
  )
}
