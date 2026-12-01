// Mision 9.2: paginas que se abren desde un link: /invitacion#token y /restablecer#token.
import { ChefHat } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '../shared/components'
import {
  acceptInvitation,
  MIN_PASSWORD,
  previewInvitation,
  resetPassword,
  ROLE_LABELS,
  type InvitationPreview,
} from '../shared/lib/account-access-api'
import { ApiError } from '../shared/lib/auth-api'

const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : 'No hay conexión con el servidor. Intentá nuevamente.'

const isInvalidLink = (error: unknown) =>
  error instanceof ApiError &&
  typeof error.payload === 'object' &&
  error.payload !== null &&
  'code' in error.payload &&
  error.payload.code === 'invalid_link'

const goToConsole = () => window.location.replace('/')

type FormErrors = { fullName?: string; password?: string; confirmation?: string }

export function AccountAccessApp() {
  const [isInvitation] = useState(() => window.location.pathname.startsWith('/invitacion'))
  const [linkToken] = useState(() => window.location.hash.slice(1))
  const [invitation, setInvitation] = useState<InvitationPreview | null>(null)
  // Error que impide seguir (link vencido o sin conexion): reemplaza al formulario.
  const [blocked, setBlocked] = useState<string | null>(
    linkToken ? null : 'El link está incompleto. Copialo entero y volvé a abrirlo.',
  )
  const [fullName, setFullName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [errors, setErrors] = useState<FormErrors>({})
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isDone, setIsDone] = useState(false)

  useEffect(() => {
    // Al pegar otro link en la misma pestana solo cambia el #: hay que volver a cargar.
    const reload = () => window.location.reload()
    window.addEventListener('hashchange', reload)
    return () => window.removeEventListener('hashchange', reload)
  }, [])

  useEffect(() => {
    if (!isInvitation || !linkToken) return
    let cancelled = false
    previewInvitation(linkToken)
      .then((preview) => {
        if (!cancelled) setInvitation(preview)
      })
      .catch((error: unknown) => {
        if (!cancelled) setBlocked(errorText(error))
      })
    return () => {
      cancelled = true
    }
  }, [isInvitation, linkToken])

  const usesExistingAccount = isInvitation && Boolean(invitation?.hasAccount)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next: FormErrors = {}
    if (usesExistingAccount) {
      if (!password) next.password = 'Escribí tu contraseña.'
    } else {
      if (isInvitation && fullName.trim().length < 2) next.fullName = 'Escribí tu nombre.'
      if (password.length < MIN_PASSWORD) {
        next.password = `La contraseña necesita al menos ${MIN_PASSWORD} caracteres.`
      } else if (password !== confirmation) {
        next.confirmation = 'Las contraseñas no coinciden.'
      }
    }
    setErrors(next)
    setErrorMessage(null)
    if (Object.keys(next).length > 0) return

    setIsSubmitting(true)
    try {
      if (isInvitation) {
        await acceptInvitation({
          token: linkToken,
          password,
          fullName: usesExistingAccount ? undefined : fullName.trim(),
        })
        // La API ya dejo la sesion iniciada en la cookie.
        goToConsole()
        return
      }
      await resetPassword({ token: linkToken, password })
      setIsDone(true)
    } catch (error) {
      if (isInvalidLink(error)) setBlocked(errorText(error))
      else setErrorMessage(errorText(error))
    }
    setIsSubmitting(false)
  }

  function field(
    id: keyof FormErrors,
    label: string,
    value: string,
    onChange: (value: string) => void,
    autoComplete: string,
    hint?: string,
  ) {
    const message = errors[id] ?? hint
    return (
      <label className="field">
        {label}
        <input
          type={id === 'fullName' ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          onChange={(event) => {
            onChange(event.target.value)
            setErrors((current) => ({ ...current, [id]: undefined }))
          }}
          aria-invalid={Boolean(errors[id])}
          aria-describedby={message ? `access-${id}-help` : undefined}
          disabled={isSubmitting}
          maxLength={id === 'fullName' ? 120 : 128}
        />
        {message ? (
          <span className={errors[id] ? 'field__error' : 'field__hint'} id={`access-${id}-help`}>
            {message}
          </span>
        ) : null}
      </label>
    )
  }

  function renderContent() {
    if (blocked) {
      return (
        <div className="login-card__form">
          <div role="alert">
            <h1 id="access-title">No se puede usar este link</h1>
            <p>{blocked}</p>
          </div>
          <Button type="button" onClick={goToConsole}>
            Ir a ingresar
          </Button>
        </div>
      )
    }

    if (isDone) {
      return (
        <div className="login-card__form">
          <div role="status">
            <h1 id="access-title">Contraseña actualizada</h1>
            <p>Cerramos tus sesiones abiertas. Ingresá con la contraseña nueva.</p>
          </div>
          <Button type="button" onClick={goToConsole}>
            Ingresar
          </Button>
        </div>
      )
    }

    if (isInvitation && !invitation) {
      return <p role="status">Revisando la invitación...</p>
    }

    const submitLabel = !isInvitation
      ? 'Guardar contraseña'
      : usesExistingAccount
        ? 'Aceptar invitación'
        : 'Crear cuenta y entrar'

    return (
      <form className="login-card__form" onSubmit={handleSubmit} noValidate>
        {invitation ? (
          <div>
            <h1 id="access-title">Sumate a {invitation.organizationName}</h1>
            <p>
              Te invitaron con el rol <strong>{ROLE_LABELS[invitation.role]}</strong>.{' '}
              {usesExistingAccount
                ? 'Ya tenés una cuenta: confirmá con tu contraseña actual.'
                : 'Creá tu cuenta para empezar.'}
            </p>
          </div>
        ) : (
          <div>
            <h1 id="access-title">Elegí una contraseña nueva</h1>
            <p>Al guardarla se cierran las sesiones abiertas de tu cuenta.</p>
          </div>
        )}
        {invitation ? (
          <label className="field">
            Email
            <input type="email" autoComplete="username" value={invitation.email} readOnly />
          </label>
        ) : null}
        {isInvitation && !usesExistingAccount
          ? field('fullName', 'Tu nombre', fullName, setFullName, 'name')
          : null}
        {usesExistingAccount
          ? field('password', 'Contraseña', password, setPassword, 'current-password')
          : field('password', 'Contraseña', password, setPassword, 'new-password', `Mínimo ${MIN_PASSWORD} caracteres.`)}
        {usesExistingAccount
          ? null
          : field('confirmation', 'Repetí la contraseña', confirmation, setConfirmation, 'new-password')}
        {errorMessage ? (
          <p className="login-card__error" role="alert">
            {errorMessage}
          </p>
        ) : null}
        <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
          {isSubmitting ? 'Guardando...' : submitLabel}
        </Button>
        {usesExistingAccount ? (
          <p className="login-card__switch">
            ¿No recordás tu contraseña? <a href="/">Recuperala desde la pantalla de ingreso</a> y volvé a abrir este
            link.
          </p>
        ) : null}
      </form>
    )
  }

  return (
    <main className="login-page">
      <section className="login-card">
        <div className="login-card__brand">
          <ChefHat aria-hidden="true" />
          <span>Gastronexo</span>
        </div>
        {renderContent()}
      </section>
    </main>
  )
}
