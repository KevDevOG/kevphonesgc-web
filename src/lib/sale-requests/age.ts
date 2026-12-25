export type SaleRequestAgeLevel = 'recent' | 'overdue' | 'old'

export interface SaleRequestAge {
  /** Time since the request was received, e.g. "Hace 5 h" or "Hace 3 días". */
  label: string
  /** True for a new request whose status has not changed in the last 24 hours. */
  isOverdue: boolean
  level: SaleRequestAgeLevel
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const OLD_AFTER_DAYS = 7

/** A new request is overdue when its last status change is before this date. */
export function getOverdueCutoff(now: number = Date.now()): Date {
  return new Date(now - DAY_MS)
}

/**
 * Age of a sale request. The label counts from the day it was received. The 24 hours count from
 * `updated_at`, which only moves when the status changes, so a request returned to "new" starts
 * again. Returns null if the dates are not valid.
 */
export function getSaleRequestAge(
  request: { status: string; created_at: string; updated_at: string },
  now: number
): SaleRequestAge | null {
  const createdAt = Date.parse(request.created_at)
  const updatedAt = Date.parse(request.updated_at)
  if (Number.isNaN(createdAt) || Number.isNaN(updatedAt)) return null

  const age = Math.max(0, now - createdAt)
  const hours = Math.floor(age / HOUR_MS)
  const days = Math.floor(age / DAY_MS)

  let label: string
  if (hours < 1) label = 'Hace menos de 1 h'
  else if (days < 1) label = `Hace ${hours} h`
  else label = days === 1 ? 'Hace 1 día' : `Hace ${days} días`

  const isOverdue = request.status === 'new' && updatedAt < getOverdueCutoff(now).getTime()
  const level = !isOverdue ? 'recent' : days >= OLD_AFTER_DAYS ? 'old' : 'overdue'

  return { label, isOverdue, level }
}
