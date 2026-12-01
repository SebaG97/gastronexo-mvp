import { Minus, Plus, Search, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { ApiError, getProductById, getProducts, type Product } from '../../shared/lib/auth-api'
import { productUnitLabelByKey } from '../products/product-units'
import {
  activeCuts,
  addProduct,
  itemError,
  itemUnitPrice,
  quantityStep,
  stepQuantity,
  useRemoteSearch,
  type DraftItem,
} from './order-draft'
import { formatMoney, formatQuantity } from './orders-format'

const PAGE_SIZE = 30

type OrderProductsStepProps = {
  token: string
  items: DraftItem[]
  onChange: (update: (items: DraftItem[]) => DraftItem[]) => void
  showErrors: boolean
  notice: string | null
}

export function OrderProductsStep({ token, items, onChange, showErrors, notice }: OrderProductsStepProps) {
  const [term, setTerm] = useState('')
  const [pendingIds, setPendingIds] = useState<string[]>([])
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  // La lista no trae los cortes: se piden una vez por producto.
  const details = useRef(new Map<string, Product>())
  const { data, isLoading, hasError } = useRemoteSearch(
    term,
    (q) => getProducts({ q: q || undefined, status: 'active', sellable: true, page: 1, pageSize: PAGE_SIZE }, token),
    token,
  )
  const products = data?.products ?? []
  const searched = term.trim()

  async function handleAdd(productId: string) {
    setErrorMessage(null)
    const known = details.current.get(productId)
    if (known) {
      onChange((current) => addProduct(current, known))
      return
    }

    setPendingIds((current) => [...current, productId])
    try {
      const { product } = await getProductById(productId, token)
      details.current.set(productId, product)
      onChange((current) => addProduct(current, product))
    } catch (error) {
      setErrorMessage(error instanceof ApiError ? error.message : 'No se pudo agregar el producto. Intentá de nuevo.')
    } finally {
      setPendingIds((current) => current.filter((id) => id !== productId))
    }
  }

  const updateItem = (key: string, patch: (item: DraftItem) => Partial<DraftItem>) =>
    onChange((current) => current.map((item) => (item.key === key ? { ...item, ...patch(item) } : item)))

  return (
    <div className="order-wizard__columns">
      <section className="order-wizard__stack" aria-label="Agregar productos">
        <label className="order-wizard__search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            aria-label="Buscar producto"
            placeholder="Nombre o código"
            value={term}
            maxLength={120}
            onChange={(event) => setTerm(event.target.value)}
          />
        </label>
        {hasError || errorMessage ? (
          <p className="members-message members-message--error" role="alert">
            {errorMessage ?? 'No se pudieron buscar los productos. Cambiá la búsqueda para reintentar.'}
          </p>
        ) : null}
        {isLoading && !data ? <p role="status">Buscando…</p> : null}
        {!isLoading && !hasError && products.length === 0 ? (
          <p role="status">{searched ? 'Ningún producto coincide.' : 'Todavía no hay productos para vender.'}</p>
        ) : null}
        <ul className="order-wizard__results order-wizard__results--products" aria-label="Productos" aria-busy={isLoading}>
          {products.map((product) => {
            const inOrder = items
              .filter((item) => item.product.id === product.id)
              .reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)
            return (
              <li key={product.id}>
                <button
                  type="button"
                  className={`order-wizard__option order-wizard__option--product${inOrder > 0 ? ' order-wizard__option--active' : ''}`}
                  aria-label={`Agregar ${product.name}`}
                  disabled={pendingIds.includes(product.id)}
                  onClick={() => void handleAdd(product.id)}
                >
                  <strong>{product.name}</strong>
                  <span>
                    {formatMoney(product.salePrice ?? 0)} / {productUnitLabelByKey[product.unit]}
                    {inOrder > 0 ? ` · ${formatQuantity(inOrder)} en el pedido` : ''}
                  </span>
                  <Plus size={20} aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
        {data && data.pagination.total > products.length ? (
          <p className="field__hint">
            Se ven {products.length} de {data.pagination.total}. Escribí para encontrar el resto.
          </p>
        ) : null}
      </section>

      <section className="order-wizard__stack" aria-label="Productos del pedido">
        <h3 className="order-wizard__heading">En el pedido ({items.length})</h3>
        {notice ? <p className="field__hint">{notice}</p> : null}
        {items.length === 0 ? <p>Tocá un producto para agregarlo.</p> : null}
        <ul className="order-wizard__lines">
          {items.map((item) => {
            const { product } = item
            const cuts = activeCuts(product)
            const unit = productUnitLabelByKey[product.unit]
            const price = itemUnitPrice(item)
            const error = showErrors ? itemError(item) : null
            return (
              <li key={item.key} className="order-line">
                <div className="order-line__top">
                  <span>
                    <strong>{product.name}</strong>
                    <small>
                      {formatMoney(price)} / {unit}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="order-line__button"
                    aria-label={`Quitar ${product.name}`}
                    onClick={() => onChange((current) => current.filter((line) => line.key !== item.key))}
                  >
                    <Trash2 size={18} aria-hidden="true" />
                  </button>
                </div>
                {cuts.length > 0 ? (
                  <select
                    className="select-input"
                    aria-label={`Corte de ${product.name}`}
                    value={cuts.some((cut) => cut.cutTypeId === item.cutTypeId) ? item.cutTypeId : ''}
                    onChange={(event) => updateItem(item.key, () => ({ cutTypeId: event.target.value }))}
                  >
                    <option value="" disabled>
                      Elegí un corte
                    </option>
                    {cuts.map((cut) => (
                      <option key={cut.id} value={cut.cutTypeId}>
                        {cut.cutTypeName}
                        {Number(cut.priceModifier) !== 0
                          ? ` (${Number(cut.priceModifier) > 0 ? '+' : '−'}${formatMoney(Math.abs(Number(cut.priceModifier)))})`
                          : ''}
                      </option>
                    ))}
                  </select>
                ) : null}
                <div className="order-line__bottom">
                  <div className="order-line__stepper">
                    <button
                      type="button"
                      className="order-line__button"
                      aria-label={`Restar ${product.name}`}
                      disabled={!(Number(item.quantity) > quantityStep(product.unit))}
                      onClick={() =>
                        updateItem(item.key, (line) => ({ quantity: stepQuantity(line.quantity, product.unit, -1) }))
                      }
                    >
                      <Minus size={18} aria-hidden="true" />
                    </button>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0.001"
                      step="0.001"
                      aria-label={`Cantidad de ${product.name}`}
                      aria-invalid={Boolean(error)}
                      value={item.quantity}
                      onChange={(event) => updateItem(item.key, () => ({ quantity: event.target.value }))}
                    />
                    <button
                      type="button"
                      className="order-line__button"
                      aria-label={`Sumar ${product.name}`}
                      onClick={() =>
                        updateItem(item.key, (line) => ({ quantity: stepQuantity(line.quantity, product.unit, 1) }))
                      }
                    >
                      <Plus size={18} aria-hidden="true" />
                    </button>
                  </div>
                  <strong>{formatMoney((Number(item.quantity) || 0) * price)}</strong>
                </div>
                {error ? (
                  <span className="field__error" role="alert">
                    {error}
                  </span>
                ) : null}
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
