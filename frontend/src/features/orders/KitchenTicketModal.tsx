// Mision 9.7: comanda para la cocina, con vista previa y descarga en PDF (antes se imprimia, 9.4).
import { useEffect, useState } from 'react'
import { Button, Modal } from '../../shared/components'
import { ApiError, getOrderById, type OrderDetail } from '../../shared/lib/auth-api'
import { buildKitchenTicket, downloadKitchenTicket } from './kitchen-ticket'

function KitchenTicket({ order }: { order: OrderDetail }) {
  const ticket = buildKitchenTicket(order)
  return (
    <article className="kitchen-ticket">
      <header className="kitchen-ticket__header">
        <span>Comanda</span>
        <strong>{ticket.orderNumber}</strong>
      </header>
      <p className="kitchen-ticket__when">{ticket.when}</p>
      <p>
        <strong>{ticket.fulfillment}</strong>
      </p>
      <p>Cliente: {ticket.customer}</p>
      {ticket.notes ? (
        <p className="kitchen-ticket__notes">
          <strong>Notas:</strong> {ticket.notes}
        </p>
      ) : null}
      <ul className="kitchen-ticket__items">
        {ticket.items.map((item) => (
          <li key={item.id}>
            <span className="kitchen-ticket__check" />
            <span>
              <strong>{item.quantity}</strong> {item.name}
              {item.cut ? <b className="kitchen-ticket__cut">Corte: {item.cut}</b> : null}
            </span>
          </li>
        ))}
      </ul>
      <footer className="kitchen-ticket__footer">{ticket.count}</footer>
    </article>
  )
}

const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : 'No hay conexión con el servidor.'

type KitchenTicketModalProps = {
  token: string
  orderId: string
  onClose: () => void
}

export function KitchenTicketModal({ token, orderId, onClose }: KitchenTicketModalProps) {
  const [order, setOrder] = useState<OrderDetail | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isDownloading, setIsDownloading] = useState(false)

  useEffect(() => {
    let cancelled = false
    getOrderById(orderId, token)
      .then((response) => {
        if (!cancelled) setOrder(response.order)
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setErrorMessage(`No se pudo cargar el pedido: ${errorText(error)} Cerrá esta ventana y volvé a intentar.`)
        }
      })
    return () => {
      cancelled = true
    }
  }, [orderId, token])

  const isCancelled = order?.status === 'cancelled'

  async function handleDownload() {
    setIsDownloading(true)
    setErrorMessage(null)
    try {
      // Se vuelven a pedir los datos: otra persona pudo cambiar el pedido con la ventana abierta.
      let current: OrderDetail
      try {
        current = (await getOrderById(orderId, token)).order
      } catch (error) {
        setErrorMessage(`No se pudo actualizar el pedido: ${errorText(error)} Volvé a intentar.`)
        return
      }
      setOrder(current)
      if (current.status === 'cancelled') return

      try {
        await downloadKitchenTicket(current)
      } catch {
        setErrorMessage('No se pudo generar el PDF. Revisá la conexión, recargá la página y volvé a intentar.')
      }
    } finally {
      setIsDownloading(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Comanda para la cocina"
      subtitle={order?.orderNumber}
      footer={
        <div className="order-wizard__footer">
          <Button type="button" variant="secondary" onClick={onClose}>
            Volver
          </Button>
          <Button
            type="button"
            disabled={!order || isCancelled || isDownloading}
            aria-busy={isDownloading}
            onClick={() => void handleDownload()}
          >
            {isDownloading ? 'Generando…' : 'Descargar PDF'}
          </Button>
        </div>
      }
    >
      <div className="order-wizard__stack">
        {!order && !errorMessage ? <p role="status">Cargando el pedido…</p> : null}
        {errorMessage ? (
          <p className="members-message members-message--error" role="alert">
            {errorMessage}
          </p>
        ) : null}
        {isCancelled ? (
          <p className="members-message members-message--error" role="alert">
            Este pedido se canceló: no hay que prepararlo.
          </p>
        ) : null}
        {order && !isCancelled ? (
          <div className="kitchen-preview">
            <KitchenTicket order={order} />
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
