import type { ReactNode } from 'react'
import { LastCashCount } from '@/components/admin/finance/LastCashCount'
import { formatEuros, formatPercentage, formatSignedEuros, getTone } from '@/lib/finance/format'
import {
  CAPITAL_GOAL, getBarFill, GOAL_YEAR, MONTHLY_REFERENCE, PROFIT_GOAL,
  type CapitalGoal, type GoalStatus, type ProfitGoal, type QuarterProgress
} from '@/lib/finance/goals'

type Props = {
  profit: ProfitGoal
  capital: CapitalGoal
  stock: { available: number; reserved: number }
  lastReconciliation: { actual_cash: number; reconciliation_date: string } | null | undefined
  today: string
}

const STATUS: Record<GoalStatus, { label: string; icon: string }> = {
  pending: { label: 'Pendiente de comenzar', icon: 'schedule' },
  behind: { label: 'Por debajo del ritmo', icon: 'trending_down' },
  on_track: { label: 'En objetivo', icon: 'trending_up' },
  reached: { label: 'Objetivo alcanzado', icon: 'check_circle' },
  missed: { label: 'Cerrado sin alcanzar', icon: 'flag' }
}

const QUARTER_MONTHS = ['ene–mar', 'abr–jun', 'jul–sep', 'oct–dic']

function Status({ status, label }: { status: GoalStatus; label?: string }) {
  return (
    <span className="admin-goals__status" data-status={status}>
      <span aria-hidden="true" className="material-symbols-outlined">{STATUS[status].icon}</span>
      {label ?? STATUS[status].label}
    </span>
  )
}

function Progress({ label, percentage, pace }: { label: string; percentage: number; pace?: number }) {
  return (
    <div className="admin-goals__bar" role="progressbar" aria-label={label}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={getBarFill(percentage)} aria-valuetext={formatPercentage(percentage)}>
      <span style={{ width: `${getBarFill(percentage)}%` }} />
      {pace !== undefined && <i style={{ left: `${getBarFill(pace)}%` }} />}
    </div>
  )
}

/** What is left, or how much the goal has been exceeded by. */
function Remaining({ amount }: { amount: number }) {
  return amount > 0
    ? <div><dt>Falta</dt><dd>{formatEuros(amount)}</dd></div>
    : <div><dt>Superado en</dt><dd data-tone={amount < 0 ? 'positive' : undefined}>{formatEuros(Math.abs(amount))}</dd></div>
}

function Quarter({ quarter }: { quarter: QuarterProgress }) {
  const { accumulated, milestone, profit, state } = quarter
  let detail: ReactNode = 'Pendiente'
  if (accumulated !== null && profit !== null) {
    detail = <>
      <strong>{formatEuros(accumulated)}</strong>
      <span>{state === 'current' ? 'En curso' : accumulated >= milestone ? 'Hito alcanzado' : `Faltaron ${formatEuros(milestone - accumulated)}`}</span>
      <span>Trimestre: {formatSignedEuros(profit)}</span>
    </>
  }
  return (
    <li data-state={state}>
      <p>T{quarter.quarter} <span>{QUARTER_MONTHS[quarter.quarter - 1]}</span></p>
      <p>Hito {formatEuros(milestone)}</p>
      <div>{detail}</div>
    </li>
  )
}

export function BusinessGoals({ profit, capital, stock, lastReconciliation, today }: Props) {
  const pending = profit.status === 'pending'
  const finished = today >= `${GOAL_YEAR + 1}-01-01`

  return (
    <section aria-labelledby="dashboard-goals-title">
      <h2 id="dashboard-goals-title" className="admin-dashboard__section-title">Objetivos {GOAL_YEAR}</h2>
      <div className="admin-goals">
        <article className="admin-goals__card admin-goals__card--main" aria-labelledby="goal-profit-title">
          <header>
            <h3 id="goal-profit-title">Beneficio anual después de gastos</h3>
            <Status status={profit.status} />
          </header>
          {pending ? (
            <>
              <p className="admin-goals__amount"><strong>{formatEuros(PROFIT_GOAL)}</strong></p>
              <p className="admin-goals__note">
                Empieza el 1 de enero de {GOAL_YEAR}: {profit.daysToStart === 1 ? 'queda 1 día' : `quedan ${profit.daysToStart} días`}. El beneficio anterior a esa fecha no cuenta.
              </p>
            </>
          ) : (
            <>
              <p className="admin-goals__amount">
                <strong data-tone={profit.accumulated < 0 ? 'negative' : undefined}>{formatEuros(profit.accumulated)}</strong>
                <span>de {formatEuros(PROFIT_GOAL)} · {formatPercentage(profit.percentage)}</span>
              </p>
              <Progress label="Beneficio anual" percentage={profit.percentage} pace={finished ? undefined : profit.expected / PROFIT_GOAL * 100} />
              <dl className="admin-goals__facts">
                <Remaining amount={profit.remaining} />
                {!finished && <div><dt>Objetivo a fecha de hoy</dt><dd>{formatEuros(profit.expected)}</dd></div>}
                {!finished && <div><dt>Diferencia con ese ritmo</dt><dd data-tone={getTone(profit.difference)}>{formatSignedEuros(profit.difference)}</dd></div>}
              </dl>
            </>
          )}
          <ol className="admin-goals__quarters" aria-label="Beneficio acumulado al final de cada trimestre">
            {profit.quarters.map(quarter => <Quarter key={quarter.quarter} quarter={quarter} />)}
          </ol>
          <p className="admin-goals__note">Media de referencia: {formatEuros(MONTHLY_REFERENCE)} al mes. Sirve para seguir el año, no es una meta de cada mes.</p>
        </article>

        <article className="admin-goals__card" aria-labelledby="goal-capital-title">
          <header>
            <h3 id="goal-capital-title">Capital operativo</h3>
            {capital.remaining <= 0 && <Status status="reached" />}
          </header>
          <p className="admin-goals__amount">
            <strong data-tone={capital.total < 0 ? 'negative' : undefined}>{formatPercentage(capital.percentage)}</strong>
            <span>{formatEuros(capital.total)} de {formatEuros(CAPITAL_GOAL)}</span>
          </p>
          <Progress label="Capital operativo" percentage={capital.percentage} />
          <dl className="admin-goals__facts">
            <div><dt>Efectivo calculado</dt><dd data-tone={capital.cash < 0 ? 'negative' : undefined}>{formatEuros(capital.cash)}</dd></div>
            <div><dt>Capital en stock</dt><dd>{formatEuros(capital.stock)}</dd></div>
            <Remaining amount={capital.remaining} />
          </dl>
          <p className="admin-goals__note">
            Stock a precio de compra: {stock.available === 1 ? '1 dispositivo' : `${stock.available} dispositivos`}{stock.reserved > 0 && ` (${stock.reserved} ${stock.reserved === 1 ? 'reservado' : 'reservados'})`}.
          </p>
          <LastCashCount count={lastReconciliation} today={today} />
        </article>
      </div>
    </section>
  )
}
