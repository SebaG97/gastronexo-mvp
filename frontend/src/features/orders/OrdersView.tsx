import { useEffect, useState } from 'react'
import { Button, LoadErrorState, Panel, StatusBadge } from '../../shared/components'
import {
  ApiError,
  getOrderById,
  getOrders,
  getOrdersBoard,
  getInsufficientStockError,
  getWarehouses,
  updateOrderStatus,
  type BoardOrder,
  type InsufficientStockError,
  type Order,
  type OrderDetail,
  type OrderDetailResponse,
  type OrderChannel,
  type OrderStatus,
  type OrdersBoardResponse,
  type Warehouse,
} from '../../shared/lib/auth-api'
import { formatDateOnly, localToday } from '../../shared/lib/dates'
import { KitchenTicketModal } from './KitchenTicketModal'
import { OrderDetailSheet } from './OrderDetailSheet'
import { OrderFormModal } from './OrderFormModal'
import { OrdersBoard } from './OrdersBoard'
import { formatMoney, statusLabelByKey, statusToneByKey } from './orders-format'

const PAGE_SIZE = 10

type OrdersViewProps = {
  token: string
  canWriteOrders: boolean
  createRequestId: number
  /** Cambia cuando entran pedidos nuevos de la tienda: recarga la lista sin parpadeo. */
  refreshKey?: number
  /** Pedido a abrir desde el aviso de pedido nuevo. */
  openOrderRequest?: { orderId: string; nonce: number } | null
}

type FormMode =
  | { type: 'closed' }
  | { type: 'create' }
  | { type: 'edit'; order: OrderDetail }

export function OrdersView({ token, canWriteOrders, createRequestId, refreshKey = 0, openOrderRequest = null }: OrdersViewProps) {
  const [orders, setOrders] = useState<Order[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [status, setStatus] = useState<OrderStatus | 'all'>('all')
  const [channel, setChannel] = useState<OrderChannel | 'all'>('all')
  const [searchTerm, setSearchTerm] = useState('')
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('')
  const [isLoadingOrders, setIsLoadingOrders] = useState(true)
  const [isLoadingDetail, setIsLoadingDetail] = useState(false)

  const [formMode, setFormMode] = useState<FormMode>({ type: 'closed' })
  const [selectedOrder, setSelectedOrder] = useState<OrderDetail | null>(null)
  const [availableTransitions, setAvailableTransitions] = useState<OrderStatus[]>([])
  const [pendingStatus, setPendingStatus] = useState<OrderStatus | null>(null)
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [dispatchWarehouseId, setDispatchWarehouseId] = useState('')
  const [stockError, setStockError] = useState<InsufficientStockError | null>(null)

  const [loadError, setLoadError] = useState<string | null>(null)
  // Mision 9.1: tablero, detalle en panel y avisos cortos.
  const [view, setView] = useState<'board' | 'history'>('board')
  const [board, setBoard] = useState<OrdersBoardResponse | null>(null)
  const [isLoadingBoard, setIsLoadingBoard] = useState(true)
  const [boardError, setBoardError] = useState<string | null>(null)
  const [isDetailOpen, setIsDetailOpen] = useState(false)
  const [ticketOrderId, setTicketOrderId] = useState<string | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; tone: 'success' | 'error'; id: number } | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchTerm(searchTerm.trim())
      setPage(1)
    }, 350)

    return () => window.clearTimeout(timer)
  }, [searchTerm])

  useEffect(() => {
    if (createRequestId > 0 && canWriteOrders) {
      setFormMode({ type: 'create' })
    }
  }, [canWriteOrders, createRequestId])

  async function loadOrders({ silent = false }: { silent?: boolean } = {}) {
    if (!silent) {
      setIsLoadingOrders(true)
    }
    setLoadError(null)

    try {
      const response = await getOrders(
        {
          q: debouncedSearchTerm || undefined,
          status,
          channel,
          page,
          pageSize: PAGE_SIZE,
        },
        token,
      )
      setOrders(response.orders)
      setTotal(response.pagination.total)
      setTotalPages(response.pagination.totalPages)
    } catch {
      if (!silent) {
        setLoadError('No se pudieron cargar los pedidos.')
        setOrders([])
      }
    } finally {
      if (!silent) {
        setIsLoadingOrders(false)
      }
    }
  }

  async function loadWarehouses() {
    try {
      const response = await getWarehouses('active', token)
      setWarehouses(response.warehouses)
      setDispatchWarehouseId((current) => current || response.warehouses[0]?.id || '')
    } catch {
      showToast('No se pudieron cargar los depósitos. Recargá la página.', 'error')
    }
  }

  useEffect(() => {
    if (view === 'history') void loadOrders()
  }, [view, debouncedSearchTerm, page, status, channel, token])

  useEffect(() => {
    if (!openOrderRequest) {
      return
    }
    void openDetail(openOrderRequest.orderId)
  }, [openOrderRequest])

  useEffect(() => {
    void loadWarehouses()
  }, [token])

  async function handleSelectOrder(orderId: string) {
    setIsLoadingDetail(true)
    setStockError(null)

    try {
      const response = await getOrderById(orderId, token)
      setSelectedOrder(response.order)
      setAvailableTransitions(response.transitions)
    } catch (error) {
      setDetailError(error instanceof ApiError ? error.message : 'No se pudo cargar el detalle del pedido.')
    } finally {
      setIsLoadingDetail(false)
    }
  }

  function handleSaved(response: OrderDetailResponse) {
    const wasEditing = formMode.type === 'edit'
    if (wasEditing) {
      setSelectedOrder(response.order)
      setAvailableTransitions(response.transitions)
      setStockError(null)
    }
    setFormMode({ type: 'closed' })
    showToast(`${response.order.orderNumber} ${wasEditing ? 'actualizado' : 'creado'}.`)
    void refreshLists()
  }

  // ---------- Mision 9.1: tablero, detalle en panel, avisos cortos ----------

  function showToast(text: string, tone: 'success' | 'error' = 'success') {
    setToast({ text, tone, id: Date.now() })
  }

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3800)
    return () => window.clearTimeout(timer)
  }, [toast])

  async function loadBoard({ silent = false }: { silent?: boolean } = {}) {
    if (!silent) setIsLoadingBoard(true)
    try {
      const response = await getOrdersBoard(token)
      setBoard(response)
      setBoardError(null)
    } catch {
      if (!silent) setBoardError('No se pudo cargar el tablero de pedidos.')
    } finally {
      if (!silent) setIsLoadingBoard(false)
    }
  }

  useEffect(() => {
    void loadBoard()
    // Otros operadores tambien mueven pedidos: refresco liviano cada 30 s.
    const timer = window.setInterval(() => void loadBoard({ silent: true }), 30_000)
    return () => window.clearInterval(timer)
  }, [token])

  useEffect(() => {
    if (refreshKey > 0) void loadBoard({ silent: true })
  }, [refreshKey])

  async function refreshLists() {
    await Promise.all([loadBoard({ silent: true }), view === 'history' ? loadOrders({ silent: true }) : Promise.resolve()])
  }

  async function openDetail(orderId: string) {
    setIsDetailOpen(true)
    setSelectedOrder(null)
    setDetailError(null)
    setStockError(null)
    await handleSelectOrder(orderId)
  }

  function closeDetail() {
    setIsDetailOpen(false)
    setSelectedOrder(null)
    setStockError(null)
    setDetailError(null)
  }

  function successTextFor(nextStatus: OrderStatus, orderNumber: string, warehouseName: string | null, reserved: boolean) {
    if (reserved) return `${orderNumber} confirmado. Stock reservado en ${warehouseName ?? 'el depósito'}.`
    if (nextStatus === 'delivered') return `${orderNumber} entregado. Stock descontado.`
    if (nextStatus === 'cancelled') return `${orderNumber} cancelado.`
    return `${orderNumber}: ${statusLabelByKey[nextStatus].toLowerCase()}.`
  }

  /** Avanzar desde la tarjeta. Si hay que elegir deposito entre varios, abre el detalle. */
  async function handleAdvanceFromCard(order: BoardOrder, nextStatus: OrderStatus) {
    const needsWarehouse = order.warehouseId === null && nextStatus !== 'cancelled'
    if (needsWarehouse && warehouses.length !== 1) {
      if (warehouses.length === 0) {
        showToast('No hay depósitos activos para reservar el stock.', 'error')
        return
      }
      await openDetail(order.id)
      return
    }
    const warehouseId = needsWarehouse ? warehouses[0].id : undefined
    setPendingOrderId(order.id)
    try {
      const response = await updateOrderStatus(order.id, nextStatus, token, warehouseId)
      showToast(successTextFor(nextStatus, order.orderNumber, response.order.warehouseName, Boolean(warehouseId)))
      await refreshLists()
    } catch (error) {
      const insufficientStock = getInsufficientStockError(error)
      if (insufficientStock) {
        await openDetail(order.id)
        setStockError(insufficientStock)
      } else {
        showToast(error instanceof ApiError ? error.message : 'No se pudo cambiar el estado.', 'error')
      }
    } finally {
      setPendingOrderId(null)
    }
  }

  async function handleStatusChange(nextStatus: OrderStatus, note?: string) {
    if (!selectedOrder) return false
    const needsWarehouse = selectedOrder.warehouseId === null && nextStatus !== 'cancelled'
    const warehouseId = needsWarehouse ? dispatchWarehouseId || warehouses[0]?.id : undefined
    if (needsWarehouse && !warehouseId) {
      setDetailError('No hay depósitos activos para reservar el stock.')
      return false
    }

    setPendingStatus(nextStatus)
    setDetailError(null)
    setStockError(null)
    try {
      const response = await updateOrderStatus(selectedOrder.id, nextStatus, token, warehouseId, note)
      setSelectedOrder(response.order)
      setAvailableTransitions(response.transitions)
      showToast(successTextFor(nextStatus, response.order.orderNumber, response.order.warehouseName, Boolean(warehouseId)))
      await refreshLists()
      // Cerrado (entregado o cancelado): no queda nada por hacer en el panel.
      if (nextStatus === 'delivered' || nextStatus === 'cancelled') closeDetail()
      return true
    } catch (error) {
      const insufficientStock = getInsufficientStockError(error)
      if (insufficientStock) setStockError(insufficientStock)
      else setDetailError(error instanceof ApiError ? error.message : 'No se pudo cambiar el estado.')
      return false
    } finally {
      setPendingStatus(null)
    }
  }

  const isFormOpen = formMode.type !== 'closed' && canWriteOrders

  return (
    <main className="page orders-page" aria-busy={isLoadingBoard}>
      <div className="page-header orders-page__header">
        <div>
          <h1>Pedidos</h1>
          <p>Mové cada pedido con el botón de su tarjeta. Tocá la tarjeta para ver el detalle.</p>
        </div>
        <div className="segmented" role="tablist" aria-label="Vista">
          <button type="button" role="tab" aria-selected={view === 'board'} className={`segmented__option${view === 'board' ? ' segmented__option--active' : ''}`} onClick={() => setView('board')}>
            Tablero
          </button>
          <button type="button" role="tab" aria-selected={view === 'history'} className={`segmented__option${view === 'history' ? ' segmented__option--active' : ''}`} onClick={() => setView('history')}>
            Historial
          </button>
        </div>
      </div>

      {view === 'board' ? (
        <>
          {boardError ? <LoadErrorState message={boardError} onRetry={() => void loadBoard()} isRetrying={isLoadingBoard} /> : null}
          {isLoadingBoard && !board ? <p>Cargando pedidos…</p> : null}
          {board ? (
            <OrdersBoard
              orders={board.orders}
              today={board.today}
              canWrite={canWriteOrders}
              pendingOrderId={pendingOrderId}
              onOpen={(orderId) => void openDetail(orderId)}
              onAdvance={(order, nextStatus) => void handleAdvanceFromCard(order, nextStatus)}
            />
          ) : null}
          {board?.truncated ? <p className="purchase-detail-notes">Hay más pedidos activos de los que entran en el tablero: usá el Historial para buscarlos.</p> : null}
        </>
      ) : (
        <Panel className="orders-panel" title="Historial de pedidos" action={loadError ? undefined : <span>Total: {total}</span>}>
          <div className="products-toolbar">
            <label className="field products-toolbar__field">
              Buscar por número o cliente
              <input type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="PED-000001 o cliente" />
            </label>
            <label className="field products-toolbar__field products-toolbar__field--compact">
              Estado
              <select className="select-input" value={status} onChange={(event) => { setStatus(event.target.value as OrderStatus | 'all'); setPage(1) }}>
                <option value="all">Todos</option>
                {Object.entries(statusLabelByKey).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <label className="field products-toolbar__field products-toolbar__field--compact">
              Canal
              <select className="select-input" value={channel} onChange={(event) => { setChannel(event.target.value as OrderChannel | 'all'); setPage(1) }}>
                <option value="all">Todos</option>
                <option value="storefront">Tienda online</option>
                <option value="admin">Carga interna</option>
              </select>
            </label>
          </div>

          {loadError ? <LoadErrorState message={loadError} onRetry={() => void loadOrders()} isRetrying={isLoadingOrders} /> : null}
          {isLoadingOrders ? <p>Cargando pedidos…</p> : null}
          {!isLoadingOrders && !loadError && orders.length === 0 ? <p>No hay pedidos para los filtros seleccionados.</p> : null}
          {!isLoadingOrders && orders.length > 0 ? (
            <ul className="orders-history">
              {orders.map((order) => (
                <li key={order.id}>
                  <button type="button" className="orders-history__row" onClick={() => void openDetail(order.id)}>
                    <span className="orders-history__main">
                      <strong>{order.orderNumber}</strong>
                      <span>{order.customerName}</span>
                    </span>
                    <span className="orders-history__meta">
                      {formatDateOnly(order.orderDate)} · {order.channel === 'storefront' ? 'Tienda' : 'Interno'} · {order.itemCount} {order.itemCount === 1 ? 'producto' : 'productos'}
                    </span>
                    <span className="orders-history__end">
                      <strong>{formatMoney(order.total)}</strong>
                      <StatusBadge tone={statusToneByKey[order.status]}>{statusLabelByKey[order.status]}</StatusBadge>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {loadError ? null : (
            <div className="products-pagination">
              <span>Página {page} de {Math.max(totalPages, 1)}</span>
              <div className="products-pagination__actions">
                <Button type="button" variant="secondary" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Anterior</Button>
                <Button type="button" variant="secondary" disabled={totalPages === 0 || page >= totalPages} onClick={() => setPage((current) => current + 1)}>Siguiente</Button>
              </div>
            </div>
          )}
        </Panel>
      )}

      {isDetailOpen ? (
        <OrderDetailSheet
          order={selectedOrder}
          isLoading={isLoadingDetail}
          transitions={availableTransitions}
          canWrite={canWriteOrders}
          warehouses={warehouses}
          dispatchWarehouseId={dispatchWarehouseId}
          onDispatchWarehouseChange={(warehouseId) => {
            setDispatchWarehouseId(warehouseId)
            setStockError(null)
          }}
          pendingStatus={pendingStatus}
          stockError={stockError}
          errorMessage={detailError}
          onAdvance={(nextStatus) => void handleStatusChange(nextStatus)}
          onCancel={(reason) => handleStatusChange('cancelled', reason)}
          onEdit={() => {
            if (selectedOrder) setFormMode({ type: 'edit', order: selectedOrder })
          }}
          onOpenTicket={() => setTicketOrderId(selectedOrder?.id ?? null)}
          onClose={closeDetail}
        />
      ) : null}

      {isFormOpen ? (
        <OrderFormModal
          token={token}
          order={formMode.type === 'edit' ? formMode.order : null}
          today={board?.today ?? localToday()}
          onClose={() => {
            setFormMode({ type: 'closed' })
            // Un intento sin respuesta pudo haberse guardado: que aparezca en el tablero.
            void refreshLists()
          }}
          onSaved={handleSaved}
        />
      ) : null}

      {ticketOrderId ? (
        <KitchenTicketModal token={token} orderId={ticketOrderId} onClose={() => setTicketOrderId(null)} />
      ) : null}

      {toast ? (
        <div key={toast.id} className={`toast toast--${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
          {toast.text}
        </div>
      ) : null}
    </main>
  )
}
