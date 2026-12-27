import { formatEuros, formatPercentage, getTone } from '@/lib/finance/format'
import { formatUnits, Notice } from './ui'

/** The two goals are independent: one before setting the warranty reserve aside and the other, after. */
export type Metric = 'netProfit' | 'available'
export const METRICS: { id: Metric; label: string; goalLabel: string }[] = [
  { id: 'netProfit', label: 'Beneficio neto', goalLabel: 'Objetivo de beneficio neto' },
  { id: 'available', label: 'Dinero disponible', goalLabel: 'Objetivo de dinero disponible' }
]
export type Amounts = Record<Metric, number>

export const formatGoalUnits = (units: number | null) => units === null ? 'No se alcanza' : formatUnits(units)
const subtract = (amount: number, other: number) => Math.round((amount - other) * 100) / 100

export function MetricSwitch({ value, onChange }: { value: Metric; onChange: (metric: Metric) => void }) {
  return (
    <div role="group" aria-label="Objetivo que se compara" className="admin-simulator__options">
      {METRICS.map(({ id, label }) => <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>{label}</button>)}
    </div>
  )
}

/** Progress of a month towards each goal. */
export function GoalProgress({ amounts, goals }: { amounts: Amounts; goals: Amounts }) {
  return (
    <div className="admin-simulator__pair">
      {METRICS.map(({ id, label, goalLabel }) => {
        const amount = amounts[id], goal = goals[id], missing = subtract(goal, amount)
        const progress = goal > 0 ? Math.floor(amount / goal * 1000) / 10 : amount >= 0 ? 100 : 0
        const width = Math.min(100, Math.max(0, progress))
        return (
          <div key={id} className="admin-simulator__goal">
            <h4>{label}</h4>
            <p><strong data-tone={getTone(amount)}>{formatEuros(amount)}</strong> <span>de {formatEuros(goal)} · {formatPercentage(progress)}</span></p>
            <div className="admin-goals__bar" role="progressbar" aria-label={goalLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={width} aria-valuetext={formatPercentage(progress)}>
              <span style={{ width: `${width}%` }} />
            </div>
            <p>{missing > 0 ? `Faltan ${formatEuros(missing)}` : `Objetivo alcanzado, con ${formatEuros(-missing || 0)} de más`}</p>
          </div>
        )
      })}
    </div>
  )
}

/** Whether each goal is reached. `units` are the devices that it takes, when they can be known. */
export function GoalNotices({ amounts, goals, units, lossReason }: { amounts: Amounts; goals: Amounts; units?: Record<Metric, number | null>; lossReason?: string }) {
  return (
    <div className="admin-simulator__pair">
      {METRICS.map(({ id, label }) => {
        const goal = formatEuros(goals[id]), missing = subtract(goals[id], amounts[id])
        const needed = units?.[id]
        return missing > 0
          ? <Notice key={id} tone="warning" title={`${label}: faltan ${formatEuros(missing)} para ${goal}`}>
              {needed === undefined ? null : needed === null ? lossReason : `Harían falta ${formatUnits(needed)} al mes, o más margen en cada uno.`}
            </Notice>
          : <Notice key={id} tone="good" title={`${label}: alcanza los ${goal}`}>
              {missing < 0 ? `Lo supera en ${formatEuros(-missing)}.` : 'Justo el objetivo.'}{typeof needed === 'number' && ` Bastan ${formatUnits(needed)} al mes.`}
            </Notice>
      })}
    </div>
  )
}

export type GoalUnitsColumn = { title: string; detail: string; units: Record<Metric | 'breakEven', number | null> }
/** Devices to sell in a month for each goal, with one or more suppositions of prices. */
export function GoalUnitsTable({ goals, columns }: { goals: Amounts; columns: GoalUnitsColumn[] }) {
  const rows: { id: Metric | 'breakEven'; label: string; detail: string }[] = [
    { id: 'netProfit', label: 'Beneficio neto', detail: formatEuros(goals.netProfit) },
    { id: 'available', label: 'Dinero disponible', detail: formatEuros(goals.available) },
    { id: 'breakEven', label: 'No perder dinero', detail: 'Punto de equilibrio' }
  ]
  return (
    <table className="admin-simulator__table">
      <caption className="sr-only">Dispositivos que hay que vender al mes para cada objetivo</caption>
      <thead><tr><th scope="col">Objetivo mensual</th>{columns.map(column => <th key={column.title} scope="col">{column.title}<small>{column.detail}</small></th>)}</tr></thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.id}>
            <th scope="row">{row.label}<small>{row.detail}</small></th>
            {columns.map(column => <td key={column.title}><strong>{column.units[row.id] ?? 'No se alcanza'}</strong></td>)}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
