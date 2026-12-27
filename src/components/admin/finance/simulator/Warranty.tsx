import { formatEuros, formatPercentage, getTone } from '@/lib/finance/format'
import type { SimulatorSettings, Warranty } from '@/lib/finance/simulator'
import { formatNumber, formatUnits, type FigureData, type StatementLine } from './ui'

/** The money set aside for warranties and what is left, always apart from the net profit. */
export function getWarrantyFigures(warranty: Warranty, { data, goal }: { data?: boolean; goal?: string } = {}): FigureData[] {
  return [
    {
      label: 'Reserva para garantías', data, value: formatEuros(warranty.reserveLeft),
      context: warranty.coveredByReserve > 0
        ? `De ${formatEuros(warranty.warrantyReserve)}, ${formatEuros(warranty.coveredByReserve)} pagan averías y devoluciones`
        : 'Dinero apartado, no un gasto'
    },
    { label: 'Disponible tras la reserva', data, value: formatEuros(warranty.available), tone: getTone(warranty.available), context: goal ?? 'Beneficio neto menos la reserva' }
  ]
}

/** From the IRPF reserve to the money available. Breakdowns and returns only appear when simulated. */
export function getWarrantyLines(warranty: Warranty, units: number, settings: SimulatorSettings, data?: boolean): StatementLine[] {
  const reserve = `${formatUnits(units)} × ${formatEuros(settings.warrantyReserve)}`
  return [
    ...(settings.simulateIncidents ? [
      { label: 'Averías en garantía', data, amount: -warranty.repairs, detail: `${formatPercentage(settings.repairRate)} de los vendidos × ${formatEuros(settings.repairCost)}` },
      { label: 'Depreciación por devoluciones', data, amount: -warranty.depreciation, detail: `${formatPercentage(settings.returnRate)} de los vendidos, que pierden el ${formatNumber(settings.returnDepreciation)} % de su precio` }
    ] : []),
    { label: 'Beneficio neto estimado', data, amount: warranty.netProfit, total: true },
    {
      label: warranty.coveredByReserve > 0 ? 'Reserva para garantías que queda' : 'Reserva para garantías', data, amount: -warranty.reserveLeft,
      detail: warranty.coveredByReserve > 0 ? `${reserve} = ${formatEuros(warranty.warrantyReserve)}, menos ${formatEuros(warranty.coveredByReserve)} ya restados arriba` : reserve
    },
    { label: 'Disponible tras la reserva', data, amount: warranty.available, total: true }
  ]
}

export function WarrantyNote({ warranty, settings }: { warranty: Warranty; settings: SimulatorSettings }) {
  if (!settings.simulateIncidents || warranty.incidents === 0) return null
  return (
    <p className="admin-simulator__context">
      {warranty.beyondReserve > 0
        ? `La reserva no basta: averías y devoluciones cuestan ${formatEuros(warranty.beyondReserve)} más de lo apartado, y eso sale de tu beneficio.`
        : `La reserva cubre todas las averías y devoluciones (${formatEuros(warranty.incidents)}). Se restan una sola vez.`}
    </p>
  )
}
