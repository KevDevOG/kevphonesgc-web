export type DeviceReservation = {
  reserved_at?: string | null
  reserved_until?: string | null
  reservation_note?: string | null
}

export const RESERVATION_NOTE_MAX = 500

/** Calendar day (YYYY-MM-DD) in the Canary Islands. */
export function getCanaryDay(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Atlantic/Canary', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date)
}

const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/**
 * Current reservation of a device, or `null`. The last day is still valid: it expires the day after.
 * An expired reservation is still a reservation until the administrator releases it.
 */
export function getReservation(device: DeviceReservation, now: Date = new Date()) {
  if (!device.reserved_at) return null
  const until = device.reserved_until || null
  const expired = until !== null && until < getCanaryDay(now)
  return {
    expired,
    status: expired ? 'Reserva vencida' : 'Reservado',
    period: until === null ? 'Sin fecha de vencimiento' : `${expired ? 'Venció el' : 'Hasta el'} ${formatDay(until)}`,
    note: device.reservation_note || null
  }
}
