/** Una compra pendiente conserva su clave hasta recibir y aceptar su confirmación. */
type AttemptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function storageKey(slug: string) {
  return `gastronexo:tienda:${slug}:intento`
}

function newAttemptKey() {
  // En producción (HTTPS) y localhost, randomUUID está disponible.
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function createCheckoutAttempts(getStorage: () => AttemptStorage, generate = newAttemptKey) {
  // También conserva la clave al navegar dentro de la app si el navegador bloquea el almacenamiento.
  const memory = new Map<string, { key: string; persisted: boolean }>()

  function get(slug: string) {
    const key = storageKey(slug)
    const previous = memory.get(slug)
    let attempt = previous?.key
    try {
      // Si otra pestaña ya confirmó y borró una clave persistida, no la resucitamos.
      attempt = getStorage().getItem(key) || (previous?.persisted ? undefined : previous?.key)
    } catch {
      // Modo privado u otras restricciones de almacenamiento.
    }
    attempt ??= generate()
    try {
      // Guardar antes del POST: si la respuesta se pierde, el próximo intento usa la misma clave.
      getStorage().setItem(key, attempt)
      memory.set(slug, { key: attempt, persisted: true })
    } catch {
      // Sin almacenamiento persistente, la clave dura lo que la instancia de la app.
      memory.set(slug, { key: attempt, persisted: false })
    }
    return attempt
  }

  function complete(slug: string, clearPersistedCart = () => {}) {
    memory.delete(slug)
    try {
      // Si no se pudo vaciar el carrito persistente, es más seguro conservar la clave.
      clearPersistedCart()
      getStorage().removeItem(storageKey(slug))
    } catch {
      // No impedir que se muestre la confirmación por un error de almacenamiento.
    }
  }

  return { get, complete }
}
