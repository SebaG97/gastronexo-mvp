import { Check, Search, UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '../../shared/components'
import { ApiError, createCustomer, getCustomers } from '../../shared/lib/auth-api'
import { useRemoteSearch, type DraftCustomer } from './order-draft'

const PAGE_SIZE = 20

const emptyForm = { name: '', phone: '', documentNumber: '', businessName: '', email: '', notes: '' }

const formFields: Array<{ key: keyof typeof emptyForm; label: string; type: string; maxLength: number }> = [
  { key: 'name', label: 'Nombre', type: 'text', maxLength: 160 },
  { key: 'phone', label: 'Teléfono', type: 'tel', maxLength: 80 },
  { key: 'documentNumber', label: 'Documento o RUC (opcional)', type: 'text', maxLength: 80 },
  { key: 'businessName', label: 'Razón social (opcional)', type: 'text', maxLength: 160 },
  { key: 'email', label: 'Email (opcional)', type: 'email', maxLength: 160 },
  { key: 'notes', label: 'Notas (opcional)', type: 'text', maxLength: 600 },
]

type OrderCustomerStepProps = {
  token: string
  selected: DraftCustomer | null
  onSelect: (customer: DraftCustomer) => void
}

export function OrderCustomerStep({ token, selected, onSelect }: OrderCustomerStepProps) {
  const [term, setTerm] = useState('')
  const [form, setForm] = useState<typeof emptyForm | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const { data, isLoading, hasError } = useRemoteSearch(
    term,
    (q) => getCustomers({ q: q || undefined, status: 'active', page: 1, pageSize: PAGE_SIZE }, token),
    token,
  )
  const customers = data?.customers ?? []
  const searched = term.trim()

  function openForm() {
    // Lo que se busco ya queda escrito: en el telefono si son numeros, si no en el nombre.
    const isPhone = /^[\d\s+().-]+$/.test(searched)
    setForm({ ...emptyForm, [isPhone ? 'phone' : 'name']: searched })
    setErrorMessage(null)
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form) return
    if (form.name.trim().length < 2) {
      setErrorMessage('Escribí el nombre del cliente.')
      return
    }

    setIsSaving(true)
    setErrorMessage(null)
    try {
      const { customer } = await createCustomer(
        {
          name: form.name.trim(),
          phone: form.phone.trim() || null,
          documentNumber: form.documentNumber.trim() || null,
          businessName: form.businessName.trim() || null,
          email: form.email.trim() || null,
          notes: form.notes.trim() || null,
        },
        token,
      )
      onSelect(customer)
    } catch (error) {
      setErrorMessage(
        error instanceof ApiError && error.status !== 400
          ? error.message
          : error instanceof ApiError
            ? 'Revisá los datos del cliente (por ejemplo, el email).'
            : 'No hay conexión con el servidor. Intentá nuevamente.',
      )
      setIsSaving(false)
    }
  }

  if (form) {
    return (
      <form className="order-wizard__stack" onSubmit={handleCreate} noValidate>
        <h3 className="order-wizard__heading">Cliente nuevo</h3>
        <div className="order-wizard__grid">
          {formFields.map(({ key, label, type, maxLength }) => (
            <label className="field" key={key}>
              {label}
              <input
                type={type}
                maxLength={maxLength}
                value={form[key]}
                onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                disabled={isSaving}
              />
            </label>
          ))}
        </div>
        {errorMessage ? (
          <p className="members-message members-message--error" role="alert">
            {errorMessage}
          </p>
        ) : null}
        <div className="order-wizard__actions">
          <Button type="button" variant="secondary" onClick={() => setForm(null)} disabled={isSaving}>
            Volver a buscar
          </Button>
          <Button type="submit" disabled={isSaving}>
            {isSaving ? 'Guardando…' : 'Crear y elegir'}
          </Button>
        </div>
      </form>
    )
  }

  // Si la busqueda encuentra clientes, crear uno va despues: evita duplicarlos.
  const createBelow = searched.length > 0 && customers.length > 0
  const createButton = (
    <button type="button" className="order-wizard__create" onClick={openForm}>
      <UserPlus size={18} aria-hidden="true" />
      {searched ? `Crear cliente "${searched}"` : 'Crear cliente nuevo'}
    </button>
  )

  return (
    <div className="order-wizard__stack">
      {selected ? (
        <p className="order-wizard__selected">
          <Check size={18} aria-hidden="true" /> Elegido: <strong>{selected.name}</strong>
        </p>
      ) : null}
      <label className="order-wizard__search">
        <Search size={18} aria-hidden="true" />
        <input
          type="search"
          aria-label="Buscar cliente"
          placeholder="Nombre, teléfono o documento"
          value={term}
          maxLength={120}
          onChange={(event) => setTerm(event.target.value)}
        />
      </label>
      {createBelow ? null : createButton}
      {hasError ? (
        <p className="members-message members-message--error" role="alert">
          No se pudieron buscar los clientes. Cambiá la búsqueda para reintentar.
        </p>
      ) : null}
      {isLoading && !data ? <p role="status">Buscando…</p> : null}
      {!isLoading && !hasError && customers.length === 0 ? (
        <p role="status">{searched ? 'Ningún cliente coincide.' : 'Todavía no hay clientes activos.'}</p>
      ) : null}
      <ul className="order-wizard__results" aria-label="Clientes" aria-busy={isLoading}>
        {customers.map((customer) => (
          <li key={customer.id}>
            <button
              type="button"
              className={`order-wizard__option${customer.id === selected?.id ? ' order-wizard__option--active' : ''}`}
              aria-pressed={customer.id === selected?.id}
              onClick={() => onSelect(customer)}
            >
              <strong>{customer.name}</strong>
              <span>
                {[customer.phone, customer.businessName, customer.documentNumber].filter(Boolean).join(' · ') ||
                  'Sin teléfono'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {createBelow ? createButton : null}
      {data && data.pagination.total > customers.length ? (
        <p className="field__hint">
          Se ven {customers.length} de {data.pagination.total}. Escribí para encontrar el resto.
        </p>
      ) : null}
    </div>
  )
}
