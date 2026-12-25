import React from 'react'
import { AdminPageShell } from '@/components/admin/layout/AdminPageShell'
import { AdminPageHeader } from '@/components/admin/layout/AdminPageHeader'
import { BusinessGoals } from '@/components/admin/dashboard/BusinessGoals'
import { ProfitChart } from '@/components/admin/dashboard/ProfitChart'
import { FinanceUnavailable } from '@/components/admin/finance/FinanceUnavailable'
import { formatEuros, formatSignedEuros, getMonthName, getTone } from '@/lib/finance/format'
import type { CapitalGoal, ProfitGoal, ProfitView } from '@/lib/finance/goals'
import type { MonthResult } from '@/lib/finance/results'
import Link from 'next/link'

export type Activity = {
  type: string
  dateStr: string
  timestamp: number
  title: string
  amount: number
  sign: string
  originalAmount?: number
}

export type DashboardAlert = {
  id: string
  title: string
  count: number
  /** Most urgent part of the alert, shown before the description. */
  highlight?: string
  description: string
  href: string
  actionLabel: string
  priority: 'high' | 'medium'
  icon: string
}

export type DashboardFinance = {
  month: MonthResult
  capital: CapitalGoal
  profitGoal: ProfitGoal
  profitViews: ProfitView[]
}

type Props = {
  /** Current day in the Canary Islands (YYYY-MM-DD). */
  today: string
  /** Null when the stock could not be read. */
  stock: { available: number; reserved: number } | null
  /** Null when any financial read failed: then no amount is shown. */
  finance: DashboardFinance | null
  /** Null without cash counts, undefined when they could not be read. */
  lastReconciliation: { actual_cash: number; reconciliation_date: string } | null | undefined
  /** Null when any of its sources could not be read. */
  recentActivities: Activity[] | null
  alerts: DashboardAlert[]
  /** Names of the alerts that could not be checked. */
  uncheckedAlerts: string[]
}

function formatDateActivity(day: string, today: string) {
  const days = Math.round((Date.parse(today) - Date.parse(day)) / 86_400_000)
  if (days === 0) return 'Hoy'
  if (days === 1) return 'Ayer'
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

export function AdminDashboard({ today, stock, finance, lastReconciliation, recentActivities, alerts, uncheckedAlerts }: Props) {
  const quickActions = [
    { href: '/admin/stock/rapido', label: 'Entrada rápida', icon: 'add_box' },
    { href: '/admin/stock/nuevo', label: 'Nuevo dispositivo', icon: 'add_circle' },
    { href: '/admin/solicitudes', label: 'Solicitudes', icon: 'inbox' },
    { href: '/admin/gastos', label: 'Registrar gasto', icon: 'receipt_long' },
    { href: '/admin/finanzas', label: 'Finanzas', icon: 'account_balance' },
  ]

  return (
    <AdminPageShell>
      <div className="admin-dashboard">
        <AdminPageHeader title="Inicio" subtitle="Resumen operativo de KevPhonesGC" action={<p className="admin-dashboard__period">{getMonthName(today)} {today.slice(0, 4)}</p>} />

        {finance && stock ? (
          <section aria-label="Indicadores principales" className="admin-dashboard__kpis">
            <div><h3>En stock</h3><strong>{stock.available}</strong><p>{stock.reserved === 0 ? 'Dispositivos disponibles' : `${stock.available - stock.reserved} disponibles · ${stock.reserved} ${stock.reserved === 1 ? 'reservado' : 'reservados'}`}</p></div>
            <div><h3>Ventas del mes</h3><strong>{formatEuros(finance.month.revenue)}</strong><p>{finance.month.units === 1 ? '1 vendido' : `${finance.month.units} vendidos`}</p></div>
            <div className="admin-dashboard__kpi-primary" data-tone={getTone(finance.month.netProfit)}>
              <h3>Beneficio del mes</h3>
              <strong data-tone={getTone(finance.month.netProfit)}>{formatSignedEuros(finance.month.netProfit)}</strong>
              <p className="admin-dashboard__kpi-parts"><span>Operaciones {formatEuros(finance.month.grossProfit)}</span> <span>Gastos {formatEuros(finance.month.expenses)}</span></p>
            </div>
            <div className="admin-dashboard__kpi-primary admin-dashboard__kpi-capital"><h3>Capital total</h3><strong>{formatEuros(finance.capital.total)}</strong><p>Efectivo calculado y stock</p></div>
          </section>
        ) : <FinanceUnavailable retryHref="/admin" />}

        {(stock?.available === 0 || (finance && finance.capital.cash < 0)) && (
          <section aria-label="Avisos operativos" className="admin-dashboard__alerts">
            {stock?.available === 0 && <Link href="/admin/stock/nuevo"><span>No hay stock disponible</span><span>Añadir dispositivo</span></Link>}
            {finance && finance.capital.cash < 0 && <Link href="/admin/finanzas"><span>El efectivo calculado es negativo</span><span>Revisar finanzas</span></Link>}
          </section>
        )}

        <section aria-labelledby="dashboard-attention-title">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 id="dashboard-attention-title" className="admin-dashboard__section-title">
              Requiere atención
            </h2>
            {alerts.length > 0 && (
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[#1f1f24] text-zinc-300 tabular-nums">
                {alerts.length} {alerts.length === 1 ? 'aviso' : 'avisos'}
              </span>
            )}
          </div>

          {alerts.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {alerts.map(alert => (
                <Link
                  key={alert.id}
                  href={alert.href}
                  className={`group flex items-center justify-between p-3.5 rounded-xl border bg-[#0b0b0e] hover:bg-[#121217] transition-all min-h-[56px] gap-3 ${
                    alert.priority === 'high'
                      ? 'border-[#1f1f24] border-l-4 border-l-red-500'
                      : alert.id === 'slow-stock'
                      ? 'border-[#1f1f24] border-l-4 border-l-orange-500'
                      : 'border-[#1f1f24] border-l-4 border-l-amber-500'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      aria-hidden="true"
                      className={`material-symbols-outlined text-[20px] flex-shrink-0 mt-0.5 ${
                        alert.priority === 'high'
                          ? 'text-red-400'
                          : alert.id === 'slow-stock'
                          ? 'text-orange-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {alert.icon}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-white group-hover:text-[var(--admin-accent-text)] transition-colors">
                          {alert.title}
                        </h3>
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                            alert.priority === 'high'
                              ? 'bg-red-500/10 text-red-400 border border-red-500/20'
                              : alert.id === 'slow-stock'
                              ? 'bg-orange-500/10 text-orange-400 border border-orange-500/20'
                              : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                          }`}
                        >
                          {alert.count}
                        </span>
                      </div>
                      {alert.highlight && (
                        <p className="text-xs font-semibold text-red-400 mt-0.5">{alert.highlight}</p>
                      )}
                      <p className="text-xs text-zinc-400 mt-0.5 line-clamp-2">
                        {alert.description}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-xs font-semibold text-[var(--admin-accent-text)] flex-shrink-0 ml-1">
                    <span className="hidden sm:inline">{alert.actionLabel}</span>
                    <span aria-hidden="true" className="material-symbols-outlined text-[16px] group-hover:translate-x-0.5 transition-transform">
                      arrow_forward
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          ) : uncheckedAlerts.length === 0 && (
            <div className="flex items-center gap-3 p-3.5 rounded-xl border border-[#1f1f24] bg-[#0b0b0e] text-zinc-400">
              <span aria-hidden="true" className="material-symbols-outlined text-emerald-400 text-[20px] flex-shrink-0">
                check_circle
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-200">Todo al día</p>
                <p className="text-xs text-zinc-400 mt-0.5">Ahora mismo no hay tareas prioritarias.</p>
              </div>
            </div>
          )}
          {uncheckedAlerts.length > 0 && (
            <p role="alert" className="admin-dashboard__unchecked">
              No se han podido comprobar los avisos de {new Intl.ListFormat('es-ES').format(uncheckedAlerts)}. <a href="/admin">Reintentar</a>
            </p>
          )}
        </section>

        {finance && stock && <BusinessGoals profit={finance.profitGoal} capital={finance.capital} stock={stock} lastReconciliation={lastReconciliation} today={today} />}

        <section aria-labelledby="dashboard-actions-title">
          <h2 id="dashboard-actions-title" className="admin-dashboard__section-title">Acciones rápidas</h2>
          <div className="admin-dashboard__actions">
            {quickActions.map(action => <Link key={action.href} href={action.href}>
              <span aria-hidden="true" className="material-symbols-outlined">{action.icon}</span><span>{action.label}</span>
            </Link>)}
          </div>
        </section>

        <div className="admin-dashboard__lower">
          {finance && <ProfitChart views={finance.profitViews} />}

          <section className="admin-dashboard__panel" aria-labelledby="dashboard-activity-title">
            <div className="admin-dashboard__panel-heading">
              <h2 id="dashboard-activity-title" className="admin-dashboard__section-title">Últimos movimientos</h2>
              <Link href="/admin/actividad">Ver todos</Link>
            </div>
            <ul className="admin-dashboard__activity">
              {recentActivities === null ? <li className="admin-dashboard__context">No se han podido leer todos los movimientos.</li> : recentActivities.length === 0 ? <li className="admin-dashboard__context">No hay movimientos recientes.</li> : recentActivities.map((act, i) => (
                <li key={i}>
                  <div><p>{act.title}</p><time dateTime={act.dateStr}>{formatDateActivity(act.dateStr, today)}</time></div>
                  <strong data-tone={getTone(act.amount < 0 ? act.amount : act.sign === '-' ? -act.amount : act.amount)}>{act.sign}{formatEuros(act.amount)}</strong>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </AdminPageShell>
  )
}
