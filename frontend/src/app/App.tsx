import { Fragment, useEffect, useMemo, useState } from 'react'
import { DashboardView } from '../features/dashboard/DashboardView'
import { CustomersView } from '../features/customers/CustomersView'
import { MembersView } from '../features/organization/MembersView'
import { OrderAlertToast } from '../features/orders/OrderAlertToast'
import { OrdersView } from '../features/orders/OrdersView'
import { useStorefrontOrderAlerts } from '../features/orders/useStorefrontOrderAlerts'
import { CutTypesView } from '../features/products/CutTypesView'
import { ProductsView } from '../features/products/ProductsView'
import { PurchasesView } from '../features/purchases/PurchasesView'
import { ProductionView } from '../features/production/ProductionView'
import { SalesView } from '../features/sales/SalesView'
import { StockView } from '../features/stock/StockView'
import { WasteView } from '../features/waste/WasteView'
import { StorefrontSettingsView } from '../features/storefront/StorefrontSettingsView'
import {
  getUserOrganizations,
  getCurrentSession,
  COOKIE_SESSION,
  forgetLegacyStoredToken,
  logout,
  login,
  register,
  type AuthRegisterRequest,
  switchOrganization,
  type AuthSession,
  type SessionOrganization,
} from '../shared/lib/auth-api'
import { ChangePasswordModal } from './components/ChangePasswordModal'
import { LoginView } from './components/LoginView'
import { SystemShell, type AppSection } from './components/SystemShell'

const sectionMetadata: Record<AppSection, { title: string; action: string }> = {
  dashboard: { title: 'Dashboard', action: 'Ver reporte' },
  products: { title: 'Productos', action: 'Nuevo producto' },
  cutTypes: { title: 'Tipos de corte', action: 'Nuevo tipo' },
  customers: { title: 'Clientes', action: 'Nuevo cliente' },
  orders: { title: 'Pedidos', action: 'Nuevo pedido' },
  purchases: { title: 'Compras', action: 'Registrar compra' },
  production: { title: 'Producción', action: 'Nueva producción' },
  waste: { title: 'Mermas', action: 'Registrar merma' },
  // Una venta es un pedido entregado: la accion lleva a crear un pedido.
  sales: { title: 'Ventas', action: 'Nuevo pedido' },
  stock: { title: 'Stock', action: 'Ajustar stock' },
  members: { title: 'Miembros', action: 'Gestionar accesos' },
  storefront: { title: 'Tienda online', action: 'Ir a pedidos' },
}

const sectionsWithPrimaryAction: AppSection[] = [
  'products',
  'cutTypes',
  'customers',
  'orders',
  'purchases',
  'production',
  'waste',
  'sales',
  'stock',
  'storefront',
]

export function App() {
  const [authStatus, setAuthStatus] = useState<'checking' | 'authenticated' | 'unauthenticated'>(
    'checking',
  )
  const [session, setSession] = useState<AuthSession | null>(null)
  const [organizations, setOrganizations] = useState<SessionOrganization[]>([])
  const [organizationSwitchError, setOrganizationSwitchError] = useState<string | null>(null)
  const [isSwitchingOrganization, setIsSwitchingOrganization] = useState(false)
  const [activeSection, setActiveSection] = useState<AppSection>('dashboard')
  const [isChangingPassword, setIsChangingPassword] = useState(false)
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [productCreateRequestId, setProductCreateRequestId] = useState(0)
  const [cutTypeCreateRequestId, setCutTypeCreateRequestId] = useState(0)
  const [customerCreateRequestId, setCustomerCreateRequestId] = useState(0)
  const [orderCreateRequestId, setOrderCreateRequestId] = useState(0)
  const [purchaseCreateRequestId, setPurchaseCreateRequestId] = useState(0)
  const [productionCreateRequestId, setProductionCreateRequestId] = useState(0)
  const [stockAdjustRequestId, setStockAdjustRequestId] = useState(0)
  const [wasteCreateRequestId, setWasteCreateRequestId] = useState(0)
  const [openOrderRequest, setOpenOrderRequest] = useState<{ orderId: string; nonce: number } | null>(null)
  const orderAlerts = useStorefrontOrderAlerts(session?.token, session?.organization.id)

  const canManageMembers =
    session?.organization.role === 'owner' || session?.organization.role === 'admin'

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  const view = useMemo(() => {
    const canWriteProducts = session?.organization.capabilities.canWriteProducts ?? false

    const views: Record<AppSection, JSX.Element> = {
      dashboard: session ? <DashboardView token={session.token} /> : <></>,
      products: session ? (
        <ProductsView
          token={session.token}
          canWriteProducts={canWriteProducts}
          createRequestId={productCreateRequestId}
        />
      ) : (
        <></>
      ),
      cutTypes: session ? (
        <CutTypesView
          token={session.token}
          canWriteProducts={canWriteProducts}
          createRequestId={cutTypeCreateRequestId}
        />
      ) : (
        <></>
      ),
      customers: session ? (
        <CustomersView
          token={session.token}
          canWriteCustomers={canWriteProducts}
          createRequestId={customerCreateRequestId}
        />
      ) : (
        <></>
      ),
      orders: session ? (
        <OrdersView
          token={session.token}
          canWriteOrders={canWriteProducts}
          createRequestId={orderCreateRequestId}
          refreshKey={orderAlerts.arrivalTick}
          openOrderRequest={openOrderRequest}
        />
      ) : (
        <></>
      ),
      purchases: session ? (
        <PurchasesView
          token={session.token}
          canWritePurchases={canWriteProducts}
          createRequestId={purchaseCreateRequestId}
        />
      ) : (
        <></>
      ),
      production: session ? (
        <ProductionView
          token={session.token}
          canWriteProduction={canWriteProducts}
          createRequestId={productionCreateRequestId}
        />
      ) : (
        <></>
      ),
      waste: session ? (
        <WasteView token={session.token} canWrite={canWriteProducts} createRequestId={wasteCreateRequestId} />
      ) : (
        <></>
      ),
      sales: session ? <SalesView token={session.token} /> : <></>,
      stock: session ? (
        <StockView
          token={session.token}
          canWriteInventory={canWriteProducts}
          createAdjustmentRequestId={stockAdjustRequestId}
        />
      ) : (
        <></>
      ),
      members: session ? (
        <MembersView
          token={session.token}
          canInviteAdmins={session.organization.role === 'owner'}
          organizationName={session.organization.name}
        />
      ) : <></>,
      storefront: session ? (
        <StorefrontSettingsView
          token={session.token}
          canManage={session.organization.role === 'owner' || session.organization.role === 'admin'}
        />
      ) : (
        <></>
      ),
    }

    return views[activeSection]
  }, [
    activeSection,
    customerCreateRequestId,
    cutTypeCreateRequestId,
    orderCreateRequestId,
    openOrderRequest,
    orderAlerts.arrivalTick,
    productCreateRequestId,
    productionCreateRequestId,
    purchaseCreateRequestId,
    session,
    stockAdjustRequestId,
    wasteCreateRequestId,
  ])

  useEffect(() => {
    if (!canManageMembers && activeSection === 'members') {
      setActiveSection('dashboard')
    }
  }, [activeSection, canManageMembers])

  useEffect(() => {
    // Mision 8.12: la sesion se recupera por la cookie HttpOnly (si no hay, /me responde 401).
    forgetLegacyStoredToken()
    const token = COOKIE_SESSION
    let cancelled = false

    const recoverSession = async () => {
      try {
        const [sessionResponse, organizationsResponse] = await Promise.all([
          getCurrentSession(token),
          getUserOrganizations(token),
        ])

        if (cancelled) {
          return
        }

        setSession({
          token,
          user: sessionResponse.user,
          organization: sessionResponse.organization,
        })
        setOrganizations(organizationsResponse.organizations)
        setAuthStatus('authenticated')
      } catch {
        if (cancelled) {
          return
        }

        setSession(null)
        setOrganizations([])
        setAuthStatus('unauthenticated')
      }
    }

    void recoverSession()

    return () => {
      cancelled = true
    }
  }, [])

  async function handleLogin(credentials: { email: string; password: string }) {
    const response = await login(credentials)

    setSession({
      token: response.token,
      user: response.user,
      organization: response.organization,
    })
    setOrganizations(response.organizations)
    setOrganizationSwitchError(null)
    setAuthStatus('authenticated')
  }

  async function handleRegister(input: AuthRegisterRequest) {
    const response = await register(input)

    setSession({
      token: response.token,
      user: response.user,
      organization: response.organization,
    })
    setOrganizations([response.organization])
    setOrganizationSwitchError(null)
    setActiveSection('dashboard')
    setAuthStatus('authenticated')
  }

  async function handleSwitchOrganization(organizationId: string) {
    if (!session || organizationId === session.organization.id) {
      return
    }

    setOrganizationSwitchError(null)
    setIsSwitchingOrganization(true)

    try {
      const switchResponse = await switchOrganization({ organizationId }, session.token)
      const [sessionResponse, organizationsResponse] = await Promise.all([
        getCurrentSession(switchResponse.token),
        getUserOrganizations(switchResponse.token),
      ])

      // La vista se re-monta por organización (ver `key` abajo); los pedidos de acción
      // primaria pendientes no deben reabrir formularios en la organización nueva.
      setProductCreateRequestId(0)
      setCutTypeCreateRequestId(0)
      setCustomerCreateRequestId(0)
      setOrderCreateRequestId(0)
      setPurchaseCreateRequestId(0)
      setProductionCreateRequestId(0)
      setStockAdjustRequestId(0)
      setSession({
        token: switchResponse.token,
        user: sessionResponse.user,
        organization: sessionResponse.organization,
      })
      setOrganizations(organizationsResponse.organizations)
    } catch {
      setOrganizationSwitchError('No se pudo cambiar la organización activa. Intentá nuevamente.')
    } finally {
      setIsSwitchingOrganization(false)
    }
  }

  function handleLogout() {
    // Borra la cookie en la API; aunque falle (sin red), la pantalla sale de la sesion.
    void logout().catch(() => undefined)
    setIsChangingPassword(false)
    setSession(null)
    setOrganizations([])
    setOrganizationSwitchError(null)
    setAuthStatus('unauthenticated')
  }

  if (authStatus === 'checking') {
    return (
      <main className="login-page" aria-busy="true" aria-live="polite">
        <section className="login-card">
          <p>Validando sesión...</p>
        </section>
      </main>
    )
  }

  if (authStatus !== 'authenticated' || !session) {
    return <LoginView onLogin={handleLogin} onRegister={handleRegister} />
  }

  const metadata = sectionMetadata[activeSection]
  const isPrimaryActionImplemented = sectionsWithPrimaryAction.includes(activeSection)
  const canWrite = session.organization.capabilities.canWriteProducts
  const primaryActionDisabledReason = !isPrimaryActionImplemented
    ? 'Próximamente'
    : !canWrite
      ? 'Requiere permisos de owner, admin u operator.'
      : undefined
  const isPrimaryActionDisabled = primaryActionDisabledReason !== undefined

  function handlePrimaryAction() {
    if (!session || isPrimaryActionDisabled) {
      return
    }

    if (activeSection === 'products') {
      if (session.organization.capabilities.canWriteProducts) {
        setProductCreateRequestId((current) => current + 1)
      }
      return
    }

    if (activeSection === 'cutTypes') {
      if (session.organization.capabilities.canWriteProducts) {
        setCutTypeCreateRequestId((current) => current + 1)
      }
      return
    }

    if (activeSection === 'customers') {
      if (session.organization.capabilities.canWriteProducts) {
        setCustomerCreateRequestId((current) => current + 1)
      }
      return
    }

    if (activeSection === 'orders' || activeSection === 'sales') {
      if (session.organization.capabilities.canWriteProducts) {
        setActiveSection('orders')
        setOrderCreateRequestId((current) => current + 1)
      }
      return
    }

    if (activeSection === 'purchases') {
      if (session.organization.capabilities.canWriteProducts) {
        setPurchaseCreateRequestId((current) => current + 1)
      }
      return
    }

    if (activeSection === 'production') {
      if (session.organization.capabilities.canWriteProducts) {
        setProductionCreateRequestId((current) => current + 1)
      }
      return
    }

    if (activeSection === 'waste') {
      if (session.organization.capabilities.canWriteProducts) {
        setWasteCreateRequestId((current) => current + 1)
      }
      return
    }

    if (activeSection === 'storefront') {
      setActiveSection('orders')
      return
    }

    if (activeSection === 'stock') {
      if (session.organization.capabilities.canWriteProducts) {
        setStockAdjustRequestId((current) => current + 1)
      }
      return
    }
  }

  return (
    <SystemShell
      activeSection={activeSection}
      activeOrganizationId={session.organization.id}
      activeOrganizationName={session.organization.name}
      canManageMembers={canManageMembers}
      isPrimaryActionDisabled={isPrimaryActionDisabled}
      primaryActionDisabledReason={primaryActionDisabledReason}
      isSwitchingOrganization={isSwitchingOrganization}
      newStorefrontOrders={orderAlerts.count}
      orderAlertsEnabled={orderAlerts.enabled}
      orderAlertsBlocked={orderAlerts.notificationState === 'denied'}
      onToggleOrderAlerts={() => void orderAlerts.toggleEnabled()}
      onLogout={handleLogout}
      onChangePassword={() => setIsChangingPassword(true)}
      onNavigate={setActiveSection}
      onPrimaryAction={handlePrimaryAction}
      onSwitchOrganization={(organizationId) => {
        void handleSwitchOrganization(organizationId)
      }}
      onThemeToggle={() => setTheme((currentTheme) => (currentTheme === 'light' ? 'dark' : 'light'))}
      organizationSwitchError={organizationSwitchError}
      organizations={organizations}
      primaryAction={metadata.action}
      theme={theme}
      title={metadata.title}
    >
      {/* H18: re-montar al cambiar de organización descarta estado local (depósito, filtros) de la anterior. */}
      <Fragment key={session.organization.id}>{view}</Fragment>
      {isChangingPassword ? (
        <ChangePasswordModal
          token={session.token}
          email={session.user.email}
          onClose={() => setIsChangingPassword(false)}
        />
      ) : null}
      <OrderAlertToast
        alert={orderAlerts.alert}
        onDismiss={orderAlerts.dismissAlert}
        onOpen={(orderId) => {
          setActiveSection('orders')
          if (orderId) setOpenOrderRequest({ orderId, nonce: Date.now() })
          orderAlerts.dismissAlert()
        }}
      />
    </SystemShell>
  )
}
