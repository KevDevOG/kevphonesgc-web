'use client'

import { useState } from 'react'
import { formatEuros, getMonthName } from '@/lib/finance/format'
import { MONTHLY_REFERENCE, type ProfitPeriod, type ProfitView } from '@/lib/finance/goals'

function describe(view: ProfitView): string {
  if (view.accumulated === null) return 'Últimos seis meses · beneficio después de gastos'
  const known = view.periods.filter(period => period.state !== 'future')
  const from = getMonthName(known[0].key).toLowerCase(), to = getMonthName(known[known.length - 1].key).toLowerCase()
  return `Acumulado de ${from === to ? from : `${from} a ${to}`} de ${view.id}: ${formatEuros(view.accumulated)}`
}

export function ProfitChart({ views }: { views: ProfitView[] }) {
  const [selected, setSelected] = useState(views[0].id)
  const [active, setActive] = useState<string | null>(null)
  const view = views.find(item => item.id === selected) ?? views[0]
  const { periods } = view

  const withReference = periods.some(period => period.reference !== null)
  const profits = periods.map(period => period.profit ?? 0)
  const high = Math.max(...profits, withReference ? MONTHLY_REFERENCE : 0, 0)
  const low = Math.min(...profits, 0)
  const span = high - low || 1
  // Air above and below the longest bars. With every month at zero, the base line stays at the bottom
  const ceiling = (high === low ? 1 : high) + span * 0.04
  const top = (value: number) => (ceiling - value) / (span * 1.08) * 100

  const bar = (period: ProfitPeriod) => {
    const profit = period.profit ?? 0
    return { top: `${top(Math.max(profit, 0))}%`, height: `${Math.abs(profit) / (span * 1.08) * 100}%` }
  }

  return (
    <section className="admin-dashboard__panel" aria-labelledby="dashboard-profit-title">
      <div className="admin-dashboard__panel-heading">
        <h2 id="dashboard-profit-title" className="admin-dashboard__section-title">Evolución del beneficio</h2>
        <div role="group" aria-label="Periodo de la gráfica" className="admin-profit-chart__views">
          {views.map(item => (
            <button key={item.id} type="button" aria-pressed={item.id === view.id} onClick={() => { setSelected(item.id); setActive(null) }}>{item.label}</button>
          ))}
        </div>
      </div>
      <p className="admin-dashboard__context">{describe(view)}</p>

      {/* The same figures are in the list below */}
      <div className="admin-profit-chart" aria-hidden="true">
        {periods.map(period => (
          <div key={period.key} className="admin-profit-chart__column" data-active={active === period.key}
            onPointerEnter={() => setActive(period.key)} onPointerLeave={() => setActive(null)}>
            <div className="admin-profit-chart__plot">
              <span className="admin-profit-chart__zero" style={{ top: `${top(0)}%` }} />
              {period.profit !== null && period.profit !== 0 && (
                <span className="admin-profit-chart__bar" data-state={period.state} data-negative={period.profit < 0} style={bar(period)} />
              )}
              {period.reference !== null && <span className="admin-profit-chart__reference" style={{ top: `${top(period.reference)}%` }} />}
            </div>
            <span className="admin-profit-chart__label">{getMonthName(period.key).slice(0, 3)}</span>
          </div>
        ))}
      </div>
      <ul className="admin-profit-chart__legend">
        {periods.some(period => period.state === 'current') && <li data-mark="current">Mes en curso</li>}
        {withReference && <li data-mark="reference">Media de referencia: {formatEuros(MONTHLY_REFERENCE)}</li>}
      </ul>

      {profits.every(profit => profit === 0) && <p className="admin-dashboard__context">Sin beneficio registrado en este periodo.</p>}
      <dl className="admin-dashboard__chart-values" aria-label="Beneficio por mes">
        {periods.filter(period => period.profit !== null).map(period => (
          <div key={period.key} data-current={period.state === 'current'} data-active={active === period.key}>
            <dt>{getMonthName(period.key).slice(0, 3)}{view.accumulated === null && ` ${period.key.slice(0, 4)}`}{period.state === 'current' && ' · en curso'}</dt>
            <dd data-negative={period.profit! < 0}>{formatEuros(period.profit!)}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
