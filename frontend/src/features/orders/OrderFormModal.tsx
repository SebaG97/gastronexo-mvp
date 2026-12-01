// Mision 9.3: cargar o editar un pedido en cuatro pasos (cliente, productos, entrega, revisar).
// Editar abre en "Revisar" y manda solo lo que cambio.
import { useEffect, useRef, useState } from 'react'
import { Button, Modal } from '../../shared/components'
import {
  ApiError,
  createOrder,
  getInsufficientStockError,
  getProductById,
  getStorefrontSettings,
  updateOrder,
  type DeliveryZone,
  type InsufficientStockError,
  type OrderDetail,
  type OrderDetailResponse,
  type OrderMutationInput,
} from '../../shared/lib/auth-api'
import { productUnitLabelByKey } from '../products/product-units'
import { OrderCustomerStep } from './OrderCustomerStep'
import { OrderDeliveryStep } from './OrderDeliveryStep'
import { StockShortageNotice } from './OrderDetailSheet'
import { OrderProductsStep } from './OrderProductsStep'
import {
  activeCuts,
  createDraftItem,
  deliveryError,
  deliveryFromOrder,
  itemError,
  itemUnitPrice,
  newAttemptKey,
  toFulfillmentInput,
  type DraftCustomer,
  type DraftDelivery,
  type DraftItem,
} from './order-draft'
import { formatMoney, formatQuantity, formatShortDate, fulfillmentLabelByKey, paymentLabelByKey } from './orders-format'

const steps = [
  { id: 'customer', label: 'Cliente' },
  { id: 'products', label: 'Productos' },
  { id: 'delivery', label: 'Entrega' },
  { id: 'review', label: 'Revisar' },
] as const

type StepId = (typeof steps)[number]['id']

type OrderFormModalProps = {
  token: string
  /** null = pedido nuevo. */
  order: OrderDetail | null
  /** Hoy en la zona horaria del negocio (YYYY-MM-DD). */
  today: string
  onClose: () => void
  onSaved: (response: OrderDetailResponse) => void
}

export function OrderFormModal({ token, order, today, onClose, onSaved }: OrderFormModalProps) {
  const [step, setStep] = useState<StepId>(order ? 'review' : 'customer')
  const [customer, setCustomer] = useState<DraftCustomer | null>(
    order ? { id: order.customerId, name: order.customerName, phone: order.customerPhone } : null,
  )
  const [items, setItems] = useState<DraftItem[]>([])
  const [itemsChanged, setItemsChanged] = useState(false)
  const [initialDelivery] = useState(() => deliveryFromOrder(order, today))
  const [delivery, setDelivery] = useState<DraftDelivery>(initialDelivery)
  const [zones, setZones] = useState<DeliveryZone[]>([])
  const [zonesError, setZonesError] = useState(false)
  const [isLoadingItems, setIsLoadingItems] = useState(order !== null)
  const [itemsLoadError, setItemsLoadError] = useState<string | null>(null)
  const [showErrors, setShowErrors] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [stockError, setStockError] = useState<InsufficientStockError | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  // El estado tarda un render en actualizarse: esto frena un segundo toque inmediato.
  const isSavingRef = useRef(false)
  // Una sola clave mientras la ventana esta abierta: reintentar no crea otro pedido.
  const [attemptKey] = useState(newAttemptKey)
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    getStorefrontSettings(token)
      .then((response) => {
        if (!cancelled) setZones(response.zones)
      })
      .catch(() => {
        if (!cancelled) setZonesError(true)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  useEffect(() => {
    if (!order) return
    let cancelled = false
    const productIds = [...new Set(order.items.map((item) => item.productId))]
    Promise.all(productIds.map((productId) => getProductById(productId, token)))
      .then((responses) => {
        if (cancelled) return
        const products = new Map(responses.map(({ product }) => [product.id, product]))
        setItems(
          order.items.map((item) =>
            createDraftItem(products.get(item.productId)!, item.cutTypeId ?? '', String(Number(item.quantity))),
          ),
        )
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setItemsLoadError(error instanceof ApiError ? error.message : 'No hay conexión con el servidor.')
      })
      .finally(() => {
        if (!cancelled) setIsLoadingItems(false)
      })
    return () => {
      cancelled = true
    }
  }, [order, token])

  const customerChanged = customer?.id !== order?.customerId
  const changedDelivery = (Object.keys(delivery) as Array<keyof DraftDelivery>).filter(
    (key) => delivery[key] !== initialDelivery[key],
  )
  const hasChanges = customerChanged || itemsChanged || changedDelivery.length > 0

  // Sin cambios en los productos, el pedido conserva los precios con los que se cargo.
  const keepsPrices = order !== null && !itemsChanged
  const subtotal = keepsPrices
    ? Number(order.subtotal)
    : items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * itemUnitPrice(item), 0)
  const keepsZone =
    order?.fulfillmentType === 'delivery' && (order.deliveryZoneId ?? '') === delivery.zoneId && delivery.zoneId !== ''
  const zone = zones.find((candidate) => candidate.id === delivery.zoneId)
  const deliveryFee = delivery.type !== 'delivery' ? 0 : Number(keepsZone ? order.deliveryFee : (zone?.fee ?? 0))
  const zoneName = keepsZone ? order.deliveryZoneName : zone?.name
  const total = subtotal + deliveryFee

  function stepError(id: StepId): string | null {
    if (id === 'customer') return customer ? null : 'Elegí un cliente.'
    if (id === 'products') {
      if (keepsPrices) return null
      if (items.length === 0) return 'Agregá al menos un producto.'
      return items.some(itemError) ? 'Revisá los productos marcados.' : null
    }
    // Un pedido viejo puede no cumplir las reglas de hoy: solo se valida si se cambia.
    if (id === 'delivery') return order && changedDelivery.length === 0 ? null : deliveryError(delivery)
    return null
  }

  function goTo(target: StepId) {
    const targetIndex = steps.findIndex((candidate) => candidate.id === target)
    const currentIndex = steps.findIndex((candidate) => candidate.id === step)
    // Para atras siempre se puede; para adelante, hasta el primer paso incompleto.
    const blocking =
      targetIndex > currentIndex ? steps.slice(0, targetIndex).find((candidate) => stepError(candidate.id)) : undefined
    setStockError(null)
    setErrorMessage(blocking ? stepError(blocking.id) : null)
    setShowErrors(Boolean(blocking))
    showStep(blocking?.id ?? target)
  }

  function showStep(next: StepId) {
    setStep(next)
    if (next !== step) contentRef.current?.closest('.modal__body')?.scrollTo({ top: 0 })
  }

  function handleClose() {
    if (isSavingRef.current) return
    if (hasChanges && !window.confirm('¿Cerrar sin guardar? Se pierden los datos cargados.')) return
    onClose()
  }

  function buildChanges(): Partial<OrderMutationInput> {
    const changes: Partial<OrderMutationInput> = {}
    const has = (...keys: Array<keyof DraftDelivery>) => keys.some((key) => changedDelivery.includes(key))
    if (customerChanged && customer) changes.customerId = customer.id
    if (itemsChanged) changes.items = buildItems()
    if (has('type', 'zoneId', 'address', 'reference')) changes.fulfillment = toFulfillmentInput(delivery)
    if (has('payment')) changes.paymentMethod = delivery.payment || null
    if (has('requestedDate')) changes.requestedDeliveryDate = delivery.requestedDate || null
    if (has('orderDate')) changes.orderDate = delivery.orderDate
    if (has('notes')) changes.notes = delivery.notes.trim() || null
    return changes
  }

  function buildItems(): OrderMutationInput['items'] {
    return items.map((item) => ({
      productId: item.product.id,
      cutTypeId: activeCuts(item.product).length > 0 ? item.cutTypeId : null,
      quantity: Number(item.quantity),
    }))
  }

  async function handleSave() {
    if (isSavingRef.current || !customer) return
    const invalid = steps.find((candidate) => stepError(candidate.id))
    if (invalid) {
      setErrorMessage(stepError(invalid.id))
      setShowErrors(true)
      showStep(invalid.id)
      return
    }

    isSavingRef.current = true
    setIsSaving(true)
    setErrorMessage(null)
    setStockError(null)
    try {
      const response = order
        ? await updateOrder(order.id, buildChanges(), token)
        : await createOrder(
            {
              customerId: customer.id,
              orderDate: delivery.orderDate,
              requestedDeliveryDate: delivery.requestedDate || null,
              notes: delivery.notes.trim() || null,
              fulfillment: toFulfillmentInput(delivery),
              paymentMethod: delivery.payment || null,
              items: buildItems(),
            },
            attemptKey,
            token,
          )
      onSaved(response)
    } catch (error) {
      const insufficientStock = getInsufficientStockError(error)
      if (insufficientStock) setStockError(insufficientStock)
      else if (error instanceof ApiError) setErrorMessage(error.message)
      else {
        setErrorMessage(
          order
            ? 'No hay conexión con el servidor. Intentá nuevamente.'
            : 'Se cortó la conexión. Tocá de nuevo el botón: si el pedido ya se había guardado, no se duplica.',
        )
      }
      isSavingRef.current = false
      setIsSaving(false)
    }
  }

  const stepIndex = steps.findIndex((candidate) => candidate.id === step)
  const reviewLines = keepsPrices
    ? order.items.map((item) => ({
        key: item.id,
        quantity: item.quantity,
        unit: item.productUnitSnapshot,
        name: item.productNameSnapshot,
        cut: item.cutNameSnapshot,
        total: Number(item.subtotal),
      }))
    : items.map((item) => ({
        key: item.key,
        quantity: item.quantity,
        unit: item.product.unit,
        name: item.product.name,
        cut: activeCuts(item.product).find((cut) => cut.cutTypeId === item.cutTypeId)?.cutTypeName ?? null,
        total: (Number(item.quantity) || 0) * itemUnitPrice(item),
      }))

  const sectionTitle = (label: string, target: StepId) => (
    <div className="order-review__title">
      <h3 className="order-wizard__heading">{label}</h3>
      <button
        type="button"
        className="link-button"
        aria-label={`Cambiar ${label.toLowerCase()}`}
        disabled={isSaving}
        onClick={() => goTo(target)}
      >
        Cambiar
      </button>
    </div>
  )

  function renderProducts() {
    if (isLoadingItems) return <p role="status">Cargando productos…</p>
    if (itemsLoadError) {
      return (
        <p className="members-message members-message--error" role="alert">
          No se pudieron cargar los productos del pedido: {itemsLoadError} Cerralo y volvé a abrirlo para cambiarlos.
        </p>
      )
    }
    return (
      <OrderProductsStep
        token={token}
        items={items}
        showErrors={showErrors}
        notice={order ? 'Si cambiás los productos, todo el pedido pasa a los precios de hoy.' : null}
        onChange={(update) => {
          setItems(update)
          setItemsChanged(true)
          setErrorMessage(null)
        }}
      />
    )
  }

  return (
    <Modal
      open
      onClose={handleClose}
      variant="drawer"
      size="lg"
      className="order-wizard"
      title={order ? `Editar ${order.orderNumber}` : 'Nuevo pedido'}
      subtitle={customer ? customer.name : undefined}
      footer={
        <div className="order-wizard__footer">
          {errorMessage ? (
            <p className="order-wizard__error" role="alert">
              {errorMessage}
            </p>
          ) : null}
          {stepIndex > 0 ? (
            <Button type="button" variant="secondary" disabled={isSaving} onClick={() => goTo(steps[stepIndex - 1].id)}>
              Atrás
            </Button>
          ) : null}
          {step === 'review' ? (
            <Button
              type="button"
              className="order-wizard__next"
              disabled={isSaving || (order !== null && !hasChanges)}
              aria-busy={isSaving}
              onClick={() => void handleSave()}
            >
              {isSaving ? 'Guardando…' : `${order ? 'Guardar cambios' : 'Crear pedido'} · ${formatMoney(total)}`}
            </Button>
          ) : (
            <Button type="button" className="order-wizard__next" onClick={() => goTo(steps[stepIndex + 1].id)}>
              Siguiente{subtotal > 0 ? ` · ${formatMoney(total)}` : ''}
            </Button>
          )}
        </div>
      }
    >
      <div ref={contentRef} className="order-wizard__stack">
        <nav className="order-steps" aria-label="Pasos del pedido">
          {steps.map((candidate, index) => (
            <button
              key={candidate.id}
              type="button"
              className={`order-steps__item${candidate.id === step ? ' order-steps__item--active' : ''}`}
              aria-current={candidate.id === step ? 'step' : undefined}
              disabled={isSaving}
              onClick={() => goTo(candidate.id)}
            >
              <span aria-hidden="true">{index + 1}</span>
              {candidate.label}
            </button>
          ))}
        </nav>

        {step === 'customer' ? (
          <OrderCustomerStep
            token={token}
            selected={customer}
            onSelect={(next) => {
              setCustomer({ id: next.id, name: next.name, phone: next.phone })
              setErrorMessage(null)
              setShowErrors(false)
              showStep(order ? 'review' : 'products')
            }}
          />
        ) : null}

        {step === 'products' ? renderProducts() : null}

        {step === 'delivery' ? (
          <OrderDeliveryStep
            delivery={delivery}
            zones={zones}
            zonesError={zonesError}
            order={order}
            today={today}
            onChange={(patch) => {
              setDelivery((current) => ({ ...current, ...patch }))
              setErrorMessage(null)
            }}
          />
        ) : null}

        {step === 'review' ? (
          <div>
            <section className="order-sheet__section">
              {sectionTitle('Cliente', 'customer')}
              <p className="order-sheet__value">{customer?.name}</p>
              {customer?.phone ? <p className="order-sheet__muted">{customer.phone}</p> : null}
            </section>

            <section className="order-sheet__section">
              {sectionTitle('Productos', 'products')}
              <ul className="order-sheet__items">
                {reviewLines.map((line) => (
                  <li key={line.key}>
                    <span className="order-sheet__item-qty">
                      {formatQuantity(line.quantity)} {productUnitLabelByKey[line.unit]}
                    </span>
                    <span>
                      {line.name}
                      {line.cut ? <span className="order-sheet__muted"> · {line.cut}</span> : null}
                    </span>
                    <span className="order-sheet__item-total">{formatMoney(line.total)}</span>
                  </li>
                ))}
              </ul>
              <dl className="order-sheet__totals">
                {deliveryFee > 0 ? (
                  <>
                    <div>
                      <dt>Productos</dt>
                      <dd>{formatMoney(subtotal)}</dd>
                    </div>
                    <div>
                      <dt>Envío</dt>
                      <dd>{formatMoney(deliveryFee)}</dd>
                    </div>
                  </>
                ) : null}
                <div className="order-sheet__total">
                  <dt>Total</dt>
                  <dd>{formatMoney(total)}</dd>
                </div>
              </dl>
            </section>

            <section className="order-sheet__section">
              {sectionTitle('Entrega', 'delivery')}
              <dl className="order-sheet__facts">
                <div>
                  <dt>Cómo</dt>
                  <dd>
                    {delivery.type ? fulfillmentLabelByKey[delivery.type] : 'Sin elegir'}
                    {delivery.type === 'delivery' && zoneName ? ` · ${zoneName}` : ''}
                  </dd>
                </div>
                <div>
                  <dt>Para cuándo</dt>
                  <dd>{delivery.requestedDate ? formatShortDate(delivery.requestedDate) : 'Sin fecha'}</dd>
                </div>
                {delivery.type === 'delivery' ? (
                  <div className="order-sheet__facts-wide">
                    <dt>Dirección</dt>
                    <dd>
                      {delivery.address}
                      {delivery.reference ? (
                        <span className="order-sheet__muted"> · {delivery.reference}</span>
                      ) : null}
                    </dd>
                  </div>
                ) : null}
                <div>
                  <dt>Pago</dt>
                  <dd>{delivery.payment ? paymentLabelByKey[delivery.payment] : 'Sin indicar'}</dd>
                </div>
              </dl>
              {delivery.notes.trim() ? <p className="order-sheet__notes">{delivery.notes}</p> : null}
            </section>

            {order?.warehouseId && order.status === 'confirmed' && itemsChanged ? (
              <p className="field__hint">
                El pedido tiene stock reservado en {order.warehouseName}: al guardar se ajusta la reserva.
              </p>
            ) : null}
            {stockError ? <StockShortageNotice error={stockError} /> : null}
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
