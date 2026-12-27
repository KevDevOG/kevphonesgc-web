'use client'

import { useState } from 'react'
import { getMonthName } from '@/lib/finance/format'
import { METRICS, MetricSwitch, type Amounts, type Metric } from './Goals'
import { formatShortMonth, formatWholeEuros } from './ui'

export type ComparisonMonth = { month: string; recorded: number; amounts: Amounts; current: boolean }

/** Recorded profit and simulated amount of each month, with the goal of that amount as a line. */
export function ComparisonChart({ months: data, goals }: { months: ComparisonMonth[]; goals: Amounts }) {
  const [metric, setMetric] = useState<Metric>('netProfit')
  const goal = goals[metric], { label } = METRICS.find(item => item.id === metric)!
  const months = data.map(month => ({ ...month, simulated: month.amounts[metric] }))
  const [active, setActive] = useState<string | null>(null)
  const values = months.flatMap(month => [month.recorded, month.simulated])
  const high = Math.max(...values, goal, 0), low = Math.min(...values, 0)
  const span = high - low || 1
  // Air above and below the longest bars
  const top = (value: number) => ((high === low ? 1 : high) + span * 0.04 - value) / (span * 1.08) * 100
  const bar = (value: number) => ({ top: `${top(Math.max(value, 0))}%`, height: `${Math.abs(value) / (span * 1.08) * 100}%` })

  return (
    <div className="admin-simulator__comparison">
      <MetricSwitch value={metric} onChange={setMetric} />
      <ul className="admin-simulator__legend">
        <li data-mark="recorded">Beneficio registrado</li>
        <li data-mark="simulated">{label}</li>
        <li data-mark="goal">Objetivo: {formatWholeEuros(goal)}</li>
      </ul>
      {/* The same figures are in the table below */}
      <div className="admin-simulator__chart" aria-hidden="true">
        {months.map(({ month, recorded, simulated }) => (
          <div key={month} data-active={active === month} onPointerEnter={() => setActive(month)} onPointerLeave={() => setActive(null)}>
            <div>
              <i data-line="zero" style={{ top: `${top(0)}%` }} />
              {recorded !== 0 && <b data-mark="recorded" data-negative={recorded < 0} style={bar(recorded)} />}
              {simulated !== 0 && <b data-mark="simulated" data-negative={simulated < 0} style={bar(simulated)} />}
              <i data-line="goal" style={{ top: `${top(goal)}%` }} />
            </div>
            <span>{getMonthName(month).slice(0, 3)}</span>
          </div>
        ))}
      </div>
      <table className="admin-simulator__table">
        <caption className="sr-only">Beneficio registrado, {label.toLowerCase()} y diferencia con el objetivo de cada mes</caption>
        <thead><tr><th scope="col">Mes</th><th scope="col">Registrado</th><th scope="col">{label}</th><th scope="col">Frente al objetivo</th></tr></thead>
        <tbody>
          {months.map(({ month, recorded, simulated, current }) => (
            <tr key={month} data-active={active === month}>
              <th scope="row">{formatShortMonth(month)}{current && <small>En curso</small>}</th>
              <td>{formatWholeEuros(recorded)}</td>
              <td>{formatWholeEuros(simulated)}</td>
              <td data-tone={simulated >= goal ? 'good' : 'warning'}>
                {simulated >= goal ? `Cumplido (+${formatWholeEuros(simulated - goal)})` : `Faltan ${formatWholeEuros(goal - simulated)}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
