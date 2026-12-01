import { useState, type FormEvent } from 'react'
import { Button, Modal } from '../../shared/components'
import { changePassword, MIN_PASSWORD } from '../../shared/lib/account-access-api'
import { ApiError } from '../../shared/lib/auth-api'

type ChangePasswordModalProps = {
  token: string
  email: string
  onClose: () => void
}

export function ChangePasswordModal({ token, email, onClose }: ChangePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isDone, setIsDone] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentPassword) return setErrorMessage('Escribí tu contraseña actual.')
    if (newPassword.length < MIN_PASSWORD) {
      return setErrorMessage(`La contraseña nueva necesita al menos ${MIN_PASSWORD} caracteres.`)
    }
    if (newPassword !== confirmation) return setErrorMessage('Las contraseñas nuevas no coinciden.')

    setErrorMessage(null)
    setIsSubmitting(true)
    try {
      await changePassword({ currentPassword, newPassword }, token)
      setIsDone(true)
    } catch (error) {
      setErrorMessage(
        error instanceof ApiError ? error.message : 'No hay conexión con el servidor. Intentá nuevamente.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const fields = [
    { label: 'Contraseña actual', value: currentPassword, set: setCurrentPassword, autoComplete: 'current-password' },
    { label: 'Contraseña nueva', value: newPassword, set: setNewPassword, autoComplete: 'new-password' },
    { label: 'Repetí la contraseña nueva', value: confirmation, set: setConfirmation, autoComplete: 'new-password' },
  ]

  return (
    <Modal
      open
      onClose={onClose}
      title="Cambiar contraseña"
      subtitle={email}
      footer={
        <div className="access-actions">{isDone ? (
          <Button type="button" onClick={onClose}>
            Listo
          </Button>
        ) : (
          <Button type="submit" form="change-password-form" disabled={isSubmitting} aria-busy={isSubmitting}>
            {isSubmitting ? 'Guardando...' : 'Guardar contraseña'}
          </Button>
        )}</div>
      }
    >
      {isDone ? (
        <p role="status">Contraseña actualizada. Cerramos tus sesiones en otros dispositivos; esta sigue abierta.</p>
      ) : (
        <form id="change-password-form" className="login-card__form" onSubmit={handleSubmit} noValidate>
          {/* Ayuda al gestor de contraseñas a saber de qué cuenta es. */}
          <input type="email" autoComplete="username" value={email} readOnly hidden />
          {fields.map(({ label, value, set, autoComplete }) => (
            <label className="field" key={label}>
              {label}
              <input
                type="password"
                autoComplete={autoComplete}
                value={value}
                onChange={(event) => set(event.target.value)}
                disabled={isSubmitting}
                maxLength={128}
              />
            </label>
          ))}
          <span className="field__hint">Mínimo {MIN_PASSWORD} caracteres.</span>
          {errorMessage ? (
            <p className="login-card__error" role="alert">
              {errorMessage}
            </p>
          ) : null}
        </form>
      )}
    </Modal>
  )
}
