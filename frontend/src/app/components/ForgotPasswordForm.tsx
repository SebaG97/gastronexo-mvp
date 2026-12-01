import { useState, type FormEvent } from 'react'
import { Button } from '../../shared/components'
import { requestPasswordReset } from '../../shared/lib/account-access-api'
import { ApiError } from '../../shared/lib/auth-api'

type ForgotPasswordFormProps = {
  initialEmail: string
  onBack: () => void
}

export function ForgotPasswordForm({ initialEmail, onBack }: ForgotPasswordFormProps) {
  const [email, setEmail] = useState(initialEmail)
  const [result, setResult] = useState<'sent' | 'unavailable' | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setErrorMessage(null)
    if (!email.trim()) {
      setErrorMessage('Escribí tu email.')
      return
    }

    setIsSubmitting(true)
    try {
      const response = await requestPasswordReset(email.trim())
      setResult(response.emailAvailable ? 'sent' : 'unavailable')
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMessage(error.status === 400 ? 'Escribí un email válido.' : error.message)
      } else {
        setErrorMessage('No hay conexión con el servidor. Intentá nuevamente.')
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form className="login-card__form" onSubmit={handleSubmit} noValidate>
      <div>
        <h1 id="login-title">Recuperar contraseña</h1>
        {result ? null : <p>Escribí el email de tu cuenta y te enviamos un link para elegir otra.</p>}
      </div>
      {result === 'sent' ? (
        <p role="status">
          Si hay una cuenta con <strong>{email.trim()}</strong>, en unos minutos te llega un link que vence en 1 hora.
          Revisá también el correo no deseado.
        </p>
      ) : null}
      {result === 'unavailable' ? (
        <p role="status">
          El envío de emails todavía no está activado. Pedile al dueño o a un administrador de tu negocio que te genere
          un link desde Miembros. Si sos el dueño, contactá a soporte.
        </p>
      ) : null}
      {result ? null : (
        <>
          <label className="field">
            Email
            <input
              type="email"
              autoComplete="email"
              placeholder="operacion@negocio.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={Boolean(errorMessage)}
              aria-describedby={errorMessage ? 'forgot-error' : undefined}
              disabled={isSubmitting}
              maxLength={320}
            />
          </label>
          {errorMessage ? (
            <p className="login-card__error" id="forgot-error" role="alert">
              {errorMessage}
            </p>
          ) : null}
          <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
            {isSubmitting ? 'Enviando...' : 'Enviar link'}
          </Button>
        </>
      )}
      <p className="login-card__switch">
        <button type="button" className="link-button" onClick={onBack}>
          Volver a ingresar
        </button>
      </p>
    </form>
  )
}
