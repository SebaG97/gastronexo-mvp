// Mision 9.4: fechas sin hora (YYYY-MM-DD). No se pasan por `new Date(...)`: las toma como
// medianoche UTC y en Paraguay se ven un dia antes.

/** "2026-12-02" -> "02/12/2026" */
export function formatDateOnly(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-')
  return `${day}/${month}/${year}`
}

/** Hoy segun el reloj del dispositivo (no en UTC: de noche ya seria "mañana"). */
export function localToday() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}
