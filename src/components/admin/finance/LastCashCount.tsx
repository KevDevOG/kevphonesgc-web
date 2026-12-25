import { formatDay, formatEuros } from '@/lib/finance/format'

type Props = {
  /** Newest cash count, null without any, undefined when it could not be read. */
  count: { actual_cash: number; reconciliation_date: string } | null | undefined
  today: string
}

/** Tells the calculated cash apart from the money that was really counted. */
export function LastCashCount({ count, today }: Props) {
  if (count === undefined) return <p className="admin-cash-count">No se ha podido leer el último arqueo.</p>
  if (count === null) return <p className="admin-cash-count">Sin arqueos registrados: el efectivo calculado no se ha comprobado.</p>

  const days = Math.round((Date.parse(today) - Date.parse(count.reconciliation_date)) / 86_400_000)
  const age = days <= 0 ? 'hoy' : days === 1 ? 'ayer' : `hace ${days} días`
  return (
    <p className="admin-cash-count">
      Último arqueo: {formatEuros(count.actual_cash)} contados el {formatDay(count.reconciliation_date)} ({age})
    </p>
  )
}
