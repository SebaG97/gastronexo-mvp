import { config } from './config.js'

/**
 * Hoy (YYYY-MM-DD) en la zona horaria del negocio. El servidor y la base de produccion estan en
 * UTC: de noche en Paraguay, su fecha ya es la del dia siguiente.
 */
export function businessToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: config.BUSINESS_TIMEZONE }).format(new Date())
}
