import { useRef, useState } from 'react'
import { Button, Modal } from '../../shared/components'

export type AccessLink = {
  title: string
  description: string
  /** Texto que acompaña al link en WhatsApp. */
  message: string
  url: string
}

type AccessLinkModalProps = {
  link: AccessLink
  onClose: () => void
}

/** Muestra un link de un solo uso. La API no lo guarda: si se cierra sin copiarlo, hay que generar otro. */
export function AccessLinkModal({ link, onClose }: AccessLinkModalProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(link.url)
      setFeedback('Link copiado.')
    } catch {
      // Sin permiso de portapapeles (o sin HTTPS): queda seleccionado para copiarlo a mano.
      inputRef.current?.focus()
      inputRef.current?.select()
      setFeedback('No se pudo copiar solo. El link quedó seleccionado: copialo a mano.')
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={link.title}
      footer={
        <div className="access-actions">
          <a
            className="button button--secondary"
            href={`https://wa.me/?text=${encodeURIComponent(`${link.message} ${link.url}`)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Enviar por WhatsApp
          </a>
          <Button type="button" onClick={() => void handleCopy()}>
            Copiar link
          </Button>
        </div>
      }
    >
      <div className="login-card__form">
        <p>{link.description}</p>
        <label className="field">
          Link
          <input ref={inputRef} value={link.url} readOnly onFocus={(event) => event.target.select()} />
        </label>
        <span className="field__hint">
          Compartilo solo con esa persona: cualquiera que tenga el link puede usarlo. No se vuelve a mostrar.
        </span>
        <span className="field__hint" role="status">
          {feedback}
        </span>
      </div>
    </Modal>
  )
}
