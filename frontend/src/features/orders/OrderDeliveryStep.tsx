import type { DeliveryZone, OrderDetail } from '../../shared/lib/auth-api'
import type { DraftDelivery, DraftFulfillment } from './order-draft'
import { addDays, formatMoney, fulfillmentLabelByKey, paymentLabelByKey } from './orders-format'

type ChoiceProps<T extends string> = {
  legend: string
  name: string
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
}

function Choice<T extends string>({ legend, name, value, options, onChange }: ChoiceProps<T>) {
  return (
    <fieldset className="order-choice">
      <legend>{legend}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className={`order-choice__option${value === option.value ? ' order-choice__option--active' : ''}`}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  )
}

const fulfillmentOptions: Array<{ value: DraftFulfillment; label: string }> = [
  { value: 'pickup', label: fulfillmentLabelByKey.pickup },
  { value: 'delivery', label: fulfillmentLabelByKey.delivery },
  { value: 'arrange', label: fulfillmentLabelByKey.arrange },
]

const paymentOptions: Array<{ value: DraftDelivery['payment']; label: string }> = [
  { value: 'cash', label: paymentLabelByKey.cash },
  { value: 'transfer', label: paymentLabelByKey.transfer },
  { value: 'card_on_delivery', label: paymentLabelByKey.card_on_delivery },
  { value: '', label: 'Sin indicar' },
]

type OrderDeliveryStepProps = {
  delivery: DraftDelivery
  onChange: (patch: Partial<DraftDelivery>) => void
  zones: DeliveryZone[]
  zonesError: boolean
  order: OrderDetail | null
  today: string
}

export function OrderDeliveryStep({ delivery, onChange, zones, zonesError, order, today }: OrderDeliveryStepProps) {
  // La zona que ya tenia el pedido se ofrece con el costo acordado, aunque hoy valga otra cosa.
  const currentZone =
    order?.deliveryZoneId && order.fulfillmentType === 'delivery'
      ? { id: order.deliveryZoneId, name: order.deliveryZoneName ?? 'Zona actual', fee: order.deliveryFee }
      : null
  const zoneOptions = [
    ...(currentZone ? [currentZone] : []),
    ...zones.filter((zone) => zone.isActive && zone.id !== currentZone?.id),
  ]
  const quickDates = [
    { label: 'Hoy', value: today },
    { label: 'Mañana', value: addDays(today, 1) },
    { label: 'Sin fecha', value: '' },
  ]

  return (
    <div className="order-wizard__stack">
      <Choice
        legend="¿Cómo se entrega?"
        name="order-fulfillment"
        value={delivery.type}
        options={fulfillmentOptions}
        onChange={(type) => onChange({ type })}
      />

      {delivery.type === 'delivery' ? (
        <div className="order-wizard__grid">
          <label className="field">
            Zona
            <select
              className="select-input"
              value={delivery.zoneId}
              onChange={(event) => onChange({ zoneId: event.target.value })}
            >
              <option value="">Sin zona (sin costo de envío)</option>
              {zoneOptions.map((zone) => (
                <option key={zone.id} value={zone.id}>
                  {zone.name} · {formatMoney(zone.fee)}
                </option>
              ))}
            </select>
            {zonesError ? (
              <span className="field__error" role="alert">
                No se pudieron cargar las zonas. Cerrá el pedido y volvé a abrirlo para reintentar.
              </span>
            ) : null}
          </label>
          <label className="field">
            Dirección
            <input
              autoComplete="off"
              maxLength={300}
              value={delivery.address}
              onChange={(event) => onChange({ address: event.target.value })}
            />
          </label>
          <label className="field order-wizard__wide">
            Referencia (opcional)
            <input
              autoComplete="off"
              maxLength={300}
              placeholder="Portón negro, frente a la plaza…"
              value={delivery.reference}
              onChange={(event) => onChange({ reference: event.target.value })}
            />
          </label>
        </div>
      ) : null}

      <div className="order-choice" role="group" aria-label="¿Para cuándo?">
        <span className="order-choice__legend">¿Para cuándo?</span>
        {quickDates.map((option) => (
          <button
            key={option.label}
            type="button"
            className={`order-choice__option${delivery.requestedDate === option.value ? ' order-choice__option--active' : ''}`}
            aria-pressed={delivery.requestedDate === option.value}
            onClick={() => onChange({ requestedDate: option.value })}
          >
            {option.label}
          </button>
        ))}
        <input
          type="date"
          className="select-input"
          aria-label="Otra fecha de entrega"
          value={delivery.requestedDate}
          onChange={(event) => onChange({ requestedDate: event.target.value })}
        />
      </div>

      <Choice
        legend="¿Cómo paga?"
        name="order-payment"
        value={delivery.payment}
        options={paymentOptions}
        onChange={(payment) => onChange({ payment })}
      />

      <div className="order-wizard__grid">
        <label className="field order-wizard__wide">
          Notas (opcional)
          <textarea
            rows={2}
            maxLength={600}
            value={delivery.notes}
            onChange={(event) => onChange({ notes: event.target.value })}
          />
        </label>
        <label className="field">
          Fecha del pedido
          <input
            type="date"
            value={delivery.orderDate}
            onChange={(event) => onChange({ orderDate: event.target.value })}
          />
        </label>
      </div>
    </div>
  )
}
