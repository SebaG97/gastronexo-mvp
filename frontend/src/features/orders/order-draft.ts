// Mision 9.3: datos y reglas del pedido que se esta cargando o editando.
import { useEffect, useState } from 'react'
import type {
  OrderDetail,
  OrderFulfillmentInput,
  Product,
  ProductUnit,
  StorefrontPaymentMethod,
} from '../../shared/lib/auth-api'

export type DraftCustomer = { id: string; name: string; phone: string | null }

export type DraftItem = {
  key: string
  product: Product
  cutTypeId: string
  quantity: string
}

/** '' = todavia no se eligio. 'arrange' = a coordinar. */
export type DraftFulfillment = '' | 'pickup' | 'delivery' | 'arrange'

export type DraftDelivery = {
  type: DraftFulfillment
  zoneId: string
  address: string
  reference: string
  payment: StorefrontPaymentMethod | ''
  requestedDate: string
  orderDate: string
  notes: string
}

/** Cuanto suman y restan los botones + y −, segun la unidad. */
const stepByUnit: Record<ProductUnit, number> = { unit: 1, box: 1, portion: 1, kg: 0.5, l: 0.5, g: 100, ml: 100 }

export const quantityStep = (unit: ProductUnit) => stepByUnit[unit]

/** Suma o resta un paso sin errores de decimales (0,1 + 0,2) ni bajar a cero. */
export function stepQuantity(quantity: string, unit: ProductUnit, direction: 1 | -1) {
  const current = Number(quantity)
  const next = Number(((Number.isFinite(current) ? current : 0) + direction * stepByUnit[unit]).toFixed(3))
  return next > 0 ? String(next) : quantity
}

export function activeCuts(product: Product) {
  return (product.cutOptions ?? [])
    .filter((option) => option.isActive && option.cutTypeIsActive)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
}

export function itemUnitPrice(item: DraftItem) {
  const cut = activeCuts(item.product).find((option) => option.cutTypeId === item.cutTypeId)
  return Number(item.product.salePrice ?? 0) + Number(cut?.priceModifier ?? 0)
}

export function itemError(item: DraftItem) {
  const cuts = activeCuts(item.product)
  if (cuts.length > 0 && !cuts.some((cut) => cut.cutTypeId === item.cutTypeId)) return 'Elegí un corte.'
  if (!(Number(item.quantity) > 0)) return 'La cantidad tiene que ser mayor a 0.'
  return null
}

let nextKey = 0

export function createDraftItem(product: Product, cutTypeId: string, quantity: string): DraftItem {
  nextKey += 1
  return { key: `item-${nextKey}`, product, cutTypeId, quantity }
}

/**
 * Agregar un producto: si tiene cortes sin usar, suma una linea con el siguiente; si no, suma
 * cantidad a la linea que ya esta.
 */
export function addProduct(items: DraftItem[], product: Product): DraftItem[] {
  const lines = items.filter((item) => item.product.id === product.id)
  const cuts = activeCuts(product)
  const unusedCut = cuts.find((cut) => !lines.some((line) => line.cutTypeId === cut.cutTypeId))
  if (lines.length === 0 || unusedCut) {
    return [...items, createDraftItem(product, unusedCut?.cutTypeId ?? '', String(quantityStep(product.unit)))]
  }
  return items.map((item) =>
    item.key === lines[0].key ? { ...item, quantity: stepQuantity(item.quantity, product.unit, 1) } : item,
  )
}

export function deliveryFromOrder(order: OrderDetail | null, today: string): DraftDelivery {
  return {
    type: order ? (order.fulfillmentType ?? 'arrange') : '',
    zoneId: order?.deliveryZoneId ?? '',
    address: order?.deliveryAddress ?? '',
    reference: order?.deliveryReference ?? '',
    payment: order?.paymentMethod ?? '',
    requestedDate: order?.requestedDeliveryDate?.slice(0, 10) ?? '',
    orderDate: order?.orderDate.slice(0, 10) ?? today,
    notes: order?.notes ?? '',
  }
}

export function deliveryError(delivery: DraftDelivery) {
  if (!delivery.type) return 'Elegí cómo se entrega el pedido.'
  if (delivery.type === 'delivery' && delivery.address.trim().length < 5) return 'Escribí la dirección de envío.'
  if (!delivery.orderDate) return 'Completá la fecha del pedido.'
  return null
}

export function toFulfillmentInput(delivery: DraftDelivery): OrderFulfillmentInput | null {
  if (delivery.type === 'pickup') return { type: 'pickup' }
  if (delivery.type !== 'delivery') return null
  return {
    type: 'delivery',
    deliveryZoneId: delivery.zoneId || null,
    address: delivery.address.trim(),
    reference: delivery.reference.trim() || null,
  }
}

/** Identifica un pedido nuevo: reintentar con la misma clave no lo duplica. */
export function newAttemptKey() {
  // randomUUID solo existe con HTTPS o en localhost.
  return 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

type SearchState<T> = { data: T | null; isLoading: boolean; hasError: boolean }

/** Busca en el servidor al dejar de escribir e ignora las respuestas que llegan tarde. */
export function useRemoteSearch<T>(term: string, search: (term: string) => Promise<T>, reloadKey: string) {
  const [state, setState] = useState<SearchState<T>>({ data: null, isLoading: true, hasError: false })
  const normalized = term.trim()

  useEffect(() => {
    let cancelled = false
    setState((current) => ({ ...current, isLoading: true, hasError: false }))
    const timer = window.setTimeout(
      () => {
        search(normalized)
          .then((data) => {
            if (!cancelled) setState({ data, isLoading: false, hasError: false })
          })
          .catch(() => {
            if (!cancelled) setState({ data: null, isLoading: false, hasError: true })
          })
      },
      normalized ? 250 : 0,
    )
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
    // `search` cambia en cada render: la busqueda depende solo del texto y de reloadKey.
  }, [normalized, reloadKey])

  return state
}
