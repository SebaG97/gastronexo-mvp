// Mision 9.2: invitaciones, recuperacion y cambio de contrasena.
import { apiRequest, type MembershipRole } from './auth-api'

export const MIN_PASSWORD = 10

export type InvitableRole = Exclude<MembershipRole, 'owner'>

export const ROLE_LABELS: Record<MembershipRole, string> = {
  owner: 'Dueño',
  admin: 'Administrador',
  operator: 'Operador',
  viewer: 'Solo lectura',
}

export type Invitation = {
  id: string
  email: string
  role: InvitableRole
  expiresAt: string
  isExpired: boolean
  canManage: boolean
}

export type InvitationPreview = {
  organizationName: string
  email: string
  role: InvitableRole
  hasAccount: boolean
}

const post = <T>(path: string, body?: unknown, token?: string) =>
  apiRequest<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }, token)

export const getInvitations = (token: string) =>
  apiRequest<{ invitations: Invitation[] }>('/api/organization/invitations', { method: 'GET' }, token)

export const createInvitation = (input: { email: string; role: InvitableRole }, token: string) =>
  post<{ url: string }>('/api/organization/invitations', input, token)

export const cancelInvitation = (id: string, token: string) =>
  apiRequest<void>(`/api/organization/invitations/${id}`, { method: 'DELETE' }, token)

export const createPasswordLink = (userId: string, token: string) =>
  post<{ url: string }>(`/api/organization/members/${userId}/password-link`, undefined, token)

export const previewInvitation = (linkToken: string) =>
  post<InvitationPreview>('/api/auth/invitations/preview', { token: linkToken })

export const acceptInvitation = (input: { token: string; fullName?: string; password: string }) =>
  post<unknown>('/api/auth/invitations/accept', input)

export const requestPasswordReset = (email: string) =>
  post<{ emailAvailable: boolean }>('/api/auth/password/forgot', { email })

export const resetPassword = (input: { token: string; password: string }) =>
  post<null>('/api/auth/password/reset', input)

export const changePassword = (input: { currentPassword: string; newPassword: string }, token: string) =>
  post<unknown>('/api/auth/password/change', input, token)
