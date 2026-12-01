// Mision 9.4: comanda para la cocina, sin precios ni telefono, en ticket de 80 mm o A4.
// Lo que se imprime es una copia fuera de la app (ver .kitchen-print en orders-board.css): al
// imprimir se oculta #root, con sus ventanas, y queda solo la comanda.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Button, Modal } from '../../shared/components'
import { ApiError, getOrderById, type OrderDetail, type ProductUnit } from '../../shared/lib/auth-api'
import { formatDateOnly } from '../../shared/lib/dates'
import { formatQuantity, fulfillmentLabelByKey } from './orders-format'

type TicketFormat = '80mm' | 'a4'

const FORMAT_STORAGE_KEY = 'gastronexo:ticket-format'
const formatOptions: Array<{ value: TicketFormat; label: string }> = [
  { value: '80mm', label: 'Ticket 80 mm' },
  { value: 'a4', label: 'Hoja A4' },
]

/** [singular, plural] */
const ticketUnits: Record<ProductUnit, [string, string]> = {
  unit: ['u.', 'u.'],
  kg: ['kg', 'kg'],
  g: ['g', 'g'],
  l: ['L', 'L'],
  ml: ['ml', 'ml'],
  box: ['caja', 'cajas'],
  portion: ['porción', 'porciones'],
}

// La impresora es de cada dispositivo: el formato se recuerda en el navegador.
function loadFormat(): TicketFormat {
  try {
    return window.localStorage.getItem(FORMAT_STORAGE_KEY) === 'a4' ? 'a4' : '80mm'
  } catch {
    return '80mm'
  }
}

function saveFormat(format: TicketFormat) {
  try {
    window.localStorage.setItem(FORMAT_STORAGE_KEY, format)
  } catch {
    // almacenamiento bloqueado: se vuelve a elegir la proxima vez
  }
}

function KitchenTicket({ order, format, printedAt }: { order: OrderDetail; format: TicketFormat; printedAt: Date }) {
  const isDelivery = order.fulfillmentType === 'delivery'
  return (
    <article className={`kitchen-ticket kitchen-ticket--${format}`}>
      <header className="kitchen-ticket__header">
        <span>Comanda</span>
        <strong>{order.orderNumber}</strong>
      </header>
      <p className="kitchen-ticket__when">
        {order.requestedDeliveryDate ? `Para el ${formatDateOnly(order.requestedDeliveryDate)}` : 'Sin fecha de entrega'}
      </p>
      <p>
        <strong>{fulfillmentLabelByKey[order.fulfillmentType ?? 'arrange']}</strong>
        {isDelivery && order.deliveryZoneName ? ` · ${order.deliveryZoneName}` : ''}
      </p>
      <p>Cliente: {order.contactName ?? order.customerName}</p>
      {/* Antes de los productos: en un pedido largo, al final pueden pasar desapercibidas. */}
      {order.notes ? (
        <p className="kitchen-ticket__notes">
          <strong>Notas:</strong> {order.notes}
        </p>
      ) : null}
      <ul className="kitchen-ticket__items">
        {order.items.map((item) => (
          <li key={item.id}>
            <span className="kitchen-ticket__check" />
            <span>
              <strong>
                {formatQuantity(item.quantity)} {ticketUnits[item.productUnitSnapshot][Number(item.quantity) > 1 ? 1 : 0]}
              </strong>{' '}
              {item.productNameSnapshot}
              {item.cutNameSnapshot ? <b className="kitchen-ticket__cut">Corte: {item.cutNameSnapshot}</b> : null}
            </span>
          </li>
        ))}
      </ul>
      <footer className="kitchen-ticket__footer">
        {/* El total de renglones permite notar si el papel se corto. */}
        {order.items.length} {order.items.length === 1 ? 'renglón' : 'renglones'} · Impreso{' '}
        {printedAt.toLocaleString('es-PY', { dateStyle: 'short', timeStyle: 'short' })}
      </footer>
    </article>
  )
}

type KitchenTicketModalProps = {
  token: string
  orderId: string
  onClose: () => void
}

export function KitchenTicketModal({ token, orderId, onClose }: KitchenTicketModalProps) {
  const [order, setOrder] = useState<OrderDetail | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [format, setFormat] = useState<TicketFormat>(loadFormat)
  const [printedAt, setPrintedAt] = useState(() => new Date())
  const [ticketHeightMm, setTicketHeightMm] = useState(200)
  const printRef = useRef<HTMLDivElement>(null)

  // Siempre se piden los datos actuales: otra persona pudo editar el pedido con el detalle abierto.
  useEffect(() => {
    let cancelled = false
    getOrderById(orderId, token)
      .then((response) => {
        if (!cancelled) setOrder(response.order)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setErrorMessage(error instanceof ApiError ? error.message : 'No hay conexión con el servidor.')
      })
    return () => {
      cancelled = true
    }
  }, [orderId, token])

  const printable = order && order.status !== 'cancelled' ? order : null

  // El papel del ticket es continuo, pero @page no admite alto automatico: se usa el del contenido.
  useLayoutEffect(() => {
    const height = printRef.current?.getBoundingClientRect().height
    if (format === '80mm' && height) setTicketHeightMm(Math.ceil((height * 25.4) / 96) + 4)
  }, [format, printable])

  function handlePrint() {
    // La hora tiene que estar en la pagina antes de abrir la impresion.
    flushSync(() => setPrintedAt(new Date()))
    window.print()
  }

  return (
    <>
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
            <Button type="button" disabled={!printable} onClick={handlePrint}>
              Imprimir
            </Button>
          </div>
        }
      >
        <div className="order-wizard__stack">
          <fieldset className="order-choice">
            <legend>Papel</legend>
            {formatOptions.map((option) => (
              <label
                key={option.value}
                className={`order-choice__option${format === option.value ? ' order-choice__option--active' : ''}`}
              >
                <input
                  type="radio"
                  name="ticket-format"
                  checked={format === option.value}
                  onChange={() => {
                    setFormat(option.value)
                    saveFormat(option.value)
                  }}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          {!order && !errorMessage ? <p role="status">Cargando el pedido…</p> : null}
          {errorMessage ? (
            <p className="members-message members-message--error" role="alert">
              No se pudo cargar el pedido: {errorMessage} Cerrá esta ventana y volvé a intentar.
            </p>
          ) : null}
          {order && !printable ? (
            <p className="members-message members-message--error" role="alert">
              Este pedido se canceló: no hay que prepararlo.
            </p>
          ) : null}
          {printable ? (
            <div className="kitchen-preview">
              <KitchenTicket order={printable} format={format} printedAt={printedAt} />
            </div>
          ) : null}
        </div>
      </Modal>

      {printable
        ? createPortal(
            <div ref={printRef} className={`kitchen-print kitchen-print--${format}`} aria-hidden="true">
              <style>
                {format === '80mm'
                  ? `@page { size: 80mm ${ticketHeightMm}mm; margin: 0; }`
                  : // Las hojas se pueden separar: cada una lleva el numero de pedido.
                    `@page { size: A4; margin: 14mm; @bottom-right { font: 10pt Arial, sans-serif; content: "${printable.orderNumber} · hoja " counter(page) " de " counter(pages); } }`}
              </style>
              <KitchenTicket order={printable} format={format} printedAt={printedAt} />
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
