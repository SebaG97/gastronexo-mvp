import { useEffect, useMemo, useState } from 'react'
import { Button, Panel, TableScroll } from '../../shared/components'
import {
  cancelInvitation,
  createInvitation,
  createPasswordLink,
  getInvitations,
  ROLE_LABELS,
  type InvitableRole,
  type Invitation,
} from '../../shared/lib/account-access-api'
import {
  ApiError,
  getOrganizationMembers,
  revokeOrganizationMember,
  type OrganizationMember,
  updateOrganizationMemberRole,
} from '../../shared/lib/auth-api'
import { AccessLinkModal, type AccessLink } from './AccessLinkModal'

type MembersViewProps = {
  token: string
  canInviteAdmins: boolean
  organizationName: string
}

export function MembersView({ token, canInviteAdmins, organizationName }: MembersViewProps) {
  const [members, setMembers] = useState<OrganizationMember[]>([])
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [accessLink, setAccessLink] = useState<AccessLink | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [pendingMemberId, setPendingMemberId] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [newRole, setNewRole] = useState<InvitableRole>('operator')

  const canShowEmptyState = useMemo(() => !isLoading && members.length === 0 && !errorMessage, [
    errorMessage,
    isLoading,
    members.length,
  ])

  async function loadMembers() {
    setErrorMessage(null)
    setIsLoading(true)

    try {
      const [membersResponse, invitationsResponse] = await Promise.all([
        getOrganizationMembers(token),
        getInvitations(token),
      ])
      setMembers(membersResponse.members)
      setInvitations(invitationsResponse.invitations)
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMessage(error.message)
      } else {
        setErrorMessage('No se pudo cargar la lista de miembros.')
      }
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void loadMembers()
  }, [token])

  async function runAction(pendingId: string | null, action: () => Promise<void>, fallbackMessage: string) {
    setErrorMessage(null)
    setSuccessMessage(null)
    setIsSubmitting(true)
    setPendingMemberId(pendingId)

    try {
      await action()
    } catch (error) {
      setErrorMessage(error instanceof ApiError ? error.message : fallbackMessage)
    } finally {
      setIsSubmitting(false)
      setPendingMemberId(null)
    }
  }

  async function invite(inviteEmail: string, role: InvitableRole) {
    const { url } = await createInvitation({ email: inviteEmail, role }, token)
    setAccessLink({
      title: 'Invitación lista',
      description: `Enviale este link a ${inviteEmail} para que entre como ${ROLE_LABELS[role]}. Vence en 7 días y se usa una sola vez.`,
      message: `Te invitaron a ${organizationName} en Gastronexo. Entrá con este link:`,
      url,
    })
    await loadMembers()
  }

  function handleInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void runAction(
      null,
      async () => {
        await invite(email.trim().toLowerCase(), newRole)
        setEmail('')
      },
      'No se pudo crear la invitación.',
    )
  }

  function handleRenewInvitation(invitation: Invitation) {
    void runAction(
      invitation.id,
      () => invite(invitation.email, invitation.role),
      'No se pudo generar el link nuevo.',
    )
  }

  function handleCancelInvitation(invitation: Invitation) {
    if (!window.confirm(`¿Cancelar la invitación de ${invitation.email}? El link deja de funcionar.`)) return
    void runAction(
      invitation.id,
      async () => {
        await cancelInvitation(invitation.id, token)
        await loadMembers()
        setSuccessMessage('Invitación cancelada.')
      },
      'No se pudo cancelar la invitación.',
    )
  }

  function handlePasswordLink(member: OrganizationMember) {
    void runAction(
      member.userId,
      async () => {
        const { url } = await createPasswordLink(member.userId, token)
        setAccessLink({
          title: 'Link para cambiar la contraseña',
          description: `Enviale este link a ${member.fullName} para que elija una contraseña nueva. Vence en 24 horas y se usa una sola vez. Hasta que lo use, su contraseña actual sigue funcionando.`,
          message: 'Elegí tu contraseña nueva de Gastronexo con este link:',
          url,
        })
      },
      'No se pudo generar el link.',
    )
  }

  async function handleChangeRole(member: OrganizationMember, role: 'admin' | 'operator' | 'viewer') {
    setErrorMessage(null)
    setSuccessMessage(null)
    setPendingMemberId(member.userId)

    try {
      await updateOrganizationMemberRole({ userId: member.userId, role }, token)
      setSuccessMessage('Rol actualizado correctamente.')
      await loadMembers()
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMessage(error.message)
      } else {
        setErrorMessage('No se pudo actualizar el rol del miembro.')
      }
    } finally {
      setPendingMemberId(null)
    }
  }

  async function handleRevokeMember(member: OrganizationMember) {
    setErrorMessage(null)
    setSuccessMessage(null)
    setPendingMemberId(member.userId)

    try {
      await revokeOrganizationMember(member.userId, token)
      setSuccessMessage('Membresía revocada correctamente.')
      await loadMembers()
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMessage(error.message)
      } else {
        setErrorMessage('No se pudo revocar la membresía.')
      }
    } finally {
      setPendingMemberId(null)
    }
  }

  return (
    <main className="page members-page" aria-busy={isLoading}>
      <div className="page-header">
        <div>
          <h1>Miembros</h1>
          <p>Gestioná roles y accesos de la organización activa.</p>
        </div>
      </div>

      <Panel className="members-panel" title="Invitar a una persona">
        <p className="members-intro">
          Se genera un link para que cree su cuenta o entre con la que ya tiene. Lo enviás vos, por ejemplo por
          WhatsApp.
        </p>
        <form className="members-form" onSubmit={handleInvite}>
          <label className="field">
            Email
            <input
              type="email"
              placeholder="persona@negocio.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={isSubmitting}
              required
            />
          </label>
          <label className="field">
            Rol
            <select
              className="select-input"
              value={newRole}
              onChange={(event) => setNewRole(event.target.value as InvitableRole)}
              disabled={isSubmitting}
            >
              {canInviteAdmins ? <option value="admin">{ROLE_LABELS.admin}</option> : null}
              <option value="operator">{ROLE_LABELS.operator}</option>
              <option value="viewer">{ROLE_LABELS.viewer}</option>
            </select>
          </label>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Procesando...' : 'Crear invitación'}
          </Button>
        </form>
      </Panel>

      {invitations.length > 0 ? (
        <Panel className="members-panel" title="Invitaciones pendientes">
          <TableScroll>
            <table className="members-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Rol</th>
                  <th>Vence</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {invitations.map((invitation) => {
                  const isDisabled = !invitation.canManage || isSubmitting

                  return (
                    <tr key={invitation.id}>
                      <td>{invitation.email}</td>
                      <td>{ROLE_LABELS[invitation.role]}</td>
                      <td>
                        {invitation.isExpired
                          ? 'Vencida'
                          : new Date(invitation.expiresAt).toLocaleDateString('es-PY')}
                      </td>
                      <td className="members-table__actions">
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={isDisabled}
                          title="Genera un link nuevo; el anterior deja de funcionar"
                          onClick={() => handleRenewInvitation(invitation)}
                        >
                          Nuevo link
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={isDisabled}
                          onClick={() => handleCancelInvitation(invitation)}
                        >
                          Cancelar
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableScroll>
        </Panel>
      ) : null}

      <Panel className="members-panel" title="Miembros de la organización">
        {isLoading ? <p>Cargando miembros...</p> : null}
        {canShowEmptyState ? <p>No hay miembros cargados para esta organización.</p> : null}

        {!isLoading && members.length > 0 ? (
          <TableScroll>
            <table className="members-table">
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Email</th>
                  <th>Rol</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => {
                  const roleOptions = [member.role, ...member.actions.assignableRoles].filter(
                    (role, index, array) => array.indexOf(role) === index,
                  )

                  return (
                    <tr key={member.userId}>
                      <td>{member.fullName}</td>
                      <td>{member.email}</td>
                      <td>{ROLE_LABELS[member.role]}</td>
                      <td className="members-table__actions">
                        <select
                          aria-label={`Rol de ${member.fullName}`}
                          className="select-input"
                          value={member.role}
                          disabled={!member.actions.canChangeRole || pendingMemberId === member.userId}
                          onChange={(event) =>
                            void handleChangeRole(
                              member,
                              event.target.value as 'admin' | 'operator' | 'viewer',
                            )
                          }
                        >
                          {roleOptions.map((role) => (
                            <option key={role} value={role}>
                              {ROLE_LABELS[role]}
                            </option>
                          ))}
                        </select>
                        {member.actions.canResetPassword ? (
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={isSubmitting || pendingMemberId === member.userId}
                            onClick={() => handlePasswordLink(member)}
                          >
                            Link de contraseña
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={!member.actions.canRevoke || pendingMemberId === member.userId}
                          onClick={() => void handleRevokeMember(member)}
                        >
                          Revocar
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableScroll>
        ) : null}
      </Panel>

      {errorMessage ? (
        <p className="members-message members-message--error" role="alert" aria-live="polite">
          {errorMessage}
        </p>
      ) : null}
      {successMessage ? (
        <p className="members-message members-message--success" role="status" aria-live="polite">
          {successMessage}
        </p>
      ) : null}

      {accessLink ? <AccessLinkModal link={accessLink} onClose={() => setAccessLink(null)} /> : null}
    </main>
  )
}
