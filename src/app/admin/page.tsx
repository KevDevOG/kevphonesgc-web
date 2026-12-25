import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { AdminPageShell } from '@/components/admin/layout/AdminPageShell'
import { AdminPageHeader } from '@/components/admin/layout/AdminPageHeader'
import { AdminDashboard, type Activity, type DashboardAlert, type DashboardFinance } from '@/components/admin/dashboard/AdminDashboard'
import { getStockAge } from '@/lib/stock-age'
import { getCanaryDay, getReservation } from '@/lib/devices/reservation'
import { getOverdueCutoff } from '@/lib/sale-requests/age'
import { getCapitalGoal, getProfitGoal, getProfitViews } from '@/lib/finance/goals'
import {
  loadCapitalMovements, loadDevices, loadExpenses, loadHistoricalSales, loadOpeningBalance, loadReconciliations, loadSales, logReadError
} from '@/lib/finance/load-finance-data'
import { getCashBreakdown, getMonth, getMonthlyResults, getStockCapital } from '@/lib/finance/results'
import { IncompleteReadError } from '@/lib/supabase/fetch-all-rows'

export const metadata = {
  title: 'KevPhonesGC Admin - Resumen'
}

async function readCount(source: string, query: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count, error } = await query
  if (error || typeof count !== 'number') throw new IncompleteReadError(source, 'count failed', error)
  return count
}

/** Result of a read, or `undefined` if it failed (already logged). */
function valueOf<T>(result: PromiseSettledResult<T>): T | undefined {
  if (result.status === 'fulfilled') return result.value
  logReadError('inicio', result.reason)
}

const nameOf = (relation: { name: string } | { name: string }[] | null | undefined) =>
  Array.isArray(relation) ? relation[0]?.name : relation?.name

export default async function AdminPage() {
  const supabase = await createClient()

  const { data: user } = await supabase.auth.getUser()
  if (!user.user || user.user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    redirect('/admin/login')
  }

  const now = new Date()
  const today = getCanaryDay(now)

  // Each read is complete or fails: a failed one is never treated as an empty list
  const [
    openingResult, salesResult, devicesResult, expensesResult, movementsResult, historyResult,
    reconciliationsResult, wantedResult, requestsResult, overdueResult
  ] = await Promise.allSettled([
    loadOpeningBalance(supabase),
    loadSales(supabase),
    loadDevices(supabase),
    loadExpenses(supabase),
    loadCapitalMovements(supabase),
    loadHistoricalSales(supabase),
    loadReconciliations(supabase),
    readCount('wanted_devices', supabase.from('wanted_devices').select('id', { count: 'exact', head: true }).eq('status', 'pending')),
    readCount('sale_requests', supabase.from('sale_requests').select('id', { count: 'exact', head: true }).eq('status', 'new')),
    readCount('sale_requests (overdue)', supabase.from('sale_requests').select('id', { count: 'exact', head: true }).eq('status', 'new').lt('updated_at', getOverdueCutoff(now.getTime()).toISOString()))
  ])
  const opening = valueOf(openingResult)
  const sales = valueOf(salesResult)
  const devices = valueOf(devicesResult)
  const expenses = valueOf(expensesResult)
  const movements = valueOf(movementsResult)
  const history = valueOf(historyResult)
  const reconciliations = valueOf(reconciliationsResult)
  const pendingWantedCount = valueOf(wantedResult)
  const pendingSaleRequestsCount = valueOf(requestsResult)
  const overdueSaleRequestsCount = valueOf(overdueResult)

  if (opening === null) {
    return (
      <AdminPageShell>
        <AdminPageHeader title="Inicio" subtitle="Resumen operativo de KevPhonesGC" />
        <div className="admin-dashboard admin-dashboard__setup">
          <p>Configura el punto de partida financiero para calcular el efectivo.</p>
          <Link href="/admin/finanzas">Configurar finanzas</Link>
        </div>
      </AdminPageShell>
    )
  }

  // ------------------------------------------------------------------
  // FINANCIAL FIGURES (all of them, or none)
  // ------------------------------------------------------------------
  let finance: DashboardFinance | null = null
  if (opening && sales && devices && expenses && movements && history) {
    try {
      const results = getMonthlyResults({ sales, devices, expenses, history })
      finance = {
        month: getMonth(results, today.slice(0, 7)),
        capital: getCapitalGoal(getCashBreakdown(opening, { sales, devices, expenses, movements }).expectedCash, getStockCapital(devices)),
        profitGoal: getProfitGoal(results, today),
        profitViews: getProfitViews(results, today)
      }
    } catch (error) {
      logReadError('inicio', error)
    }
  }

  // ------------------------------------------------------------------
  // RECENT ACTIVITY (6 most recent)
  // ------------------------------------------------------------------
  const allActivities: Activity[] = []

  const deviceById = new Map((devices ?? []).map(device => [device.id, device]))

  ;(sales ?? []).forEach(s => {
    const devName = nameOf(deviceById.get(s.device_id)?.device_models)
    allActivities.push({
      type: 'sale',
      dateStr: s.sold_at, // Use business date for sorting conceptually, or created_at
      timestamp: new Date(s.created_at).getTime(),
      title: `Venta: ${devName || 'Dispositivo'}`,
      amount: Number(s.final_sale_price),
      sign: '+'
    })
  })

  ;(devices ?? []).forEach(d => {
    const devName = nameOf(d.device_models)
    allActivities.push({
      type: 'purchase',
      dateStr: d.purchased_at,
      timestamp: new Date(d.created_at).getTime(),
      title: `Compra: ${devName || 'Dispositivo'}`,
      amount: Number(d.purchase_price),
      sign: '-'
    })
  })

  ;(expenses ?? []).forEach(e => {
    const catName = nameOf(e.expense_categories)
    allActivities.push({
      type: 'expense',
      dateStr: e.expense_date,
      timestamp: new Date(e.created_at).getTime(),
      title: `Gasto: ${catName || 'General'}`,
      amount: Number(e.amount),
      sign: '-'
    })
  })

  ;(movements ?? []).forEach(c => {
    let title = 'Movimiento'
    let sign = '+'
    if (c.movement_type === 'contribution') { title = 'Aportación: Capital' }
    else if (c.movement_type === 'withdrawal') { title = 'Retirada: Capital'; sign = '-' }
    else if (c.movement_type === 'adjustment') { 
      title = 'Ajuste: Conciliación'
      sign = Number(c.amount) < 0 ? '-' : '+'
    }

    allActivities.push({
      type: 'capital',
      dateStr: c.movement_date,
      timestamp: new Date(c.created_at).getTime(),
      title,
      amount: Math.abs(Number(c.amount)),
      sign,
      originalAmount: Number(c.amount)
    })
  })

  // Sort by real creation/registration time for an accurate activity feed
  allActivities.sort((a, b) => b.timestamp - a.timestamp)
  // A list without one of its sources would hide movements
  const recentActivities = sales && devices && expenses && movements ? allActivities.slice(0, 6) : null

  // ------------------------------------------------------------------
  // OPERATIONAL ALERTS
  // ------------------------------------------------------------------
  const availableDevices = (devices ?? []).filter(d => d.status === 'available')
  let slowStockCount = 0
  let staleStockCount = 0

  availableDevices.forEach(d => {
    const age = getStockAge(d.purchased_at)
    if (!age) return
    if (age.level === 'stale') {
      staleStockCount++
    } else if (age.level === 'slow') {
      slowStockCount++
    }
  })

  const alerts: DashboardAlert[] = []
  const uncheckedAlerts = [
    ...(devices ? [] : ['stock', 'reservas']),
    ...(pendingSaleRequestsCount === undefined || overdueSaleRequestsCount === undefined ? ['solicitudes de venta'] : []),
    ...(pendingWantedCount === undefined ? ['búsquedas de clientes'] : [])
  ]

  if (staleStockCount > 0) {
    alerts.push({
      id: 'stale-stock',
      title: 'Stock estancado',
      count: staleStockCount,
      description: `${staleStockCount} ${staleStockCount === 1 ? 'dispositivo lleva más de 30 días en stock' : 'dispositivos llevan más de 30 días en stock'}`,
      href: '/admin/stock?antiguedad=stale',
      actionLabel: 'Ver stock',
      priority: 'high',
      icon: 'hourglass_disabled',
    })
  }

  const finalSaleRequestsCount = pendingSaleRequestsCount ?? 0
  if (finalSaleRequestsCount > 0) {
    const overdueCount = overdueSaleRequestsCount ?? 0
    alerts.push({
      id: 'sale-requests',
      title: 'Solicitudes de venta',
      count: finalSaleRequestsCount,
      highlight: overdueCount > 0
        ? `${overdueCount} ${overdueCount === 1 ? 'lleva' : 'llevan'} más de 24 h sin cambiar de estado`
        : undefined,
      description: `${finalSaleRequestsCount} ${finalSaleRequestsCount === 1 ? 'solicitud nueva pendiente de revisión' : 'solicitudes nuevas pendientes de revisión'}`,
      href: '/admin/solicitudes',
      actionLabel: 'Ver solicitudes',
      // Only requests received in the last 24 hours: a normal task, not a priority one
      priority: overdueSaleRequestsCount === 0 ? 'medium' : 'high',
      icon: 'mark_email_unread',
    })
  }

  if (slowStockCount > 0) {
    alerts.push({
      id: 'slow-stock',
      title: 'Stock lento',
      count: slowStockCount,
      description: `${slowStockCount} ${slowStockCount === 1 ? 'dispositivo lleva más de 14 días en stock' : 'dispositivos llevan más de 14 días en stock'}`,
      href: '/admin/stock?antiguedad=slow',
      actionLabel: 'Ver stock',
      priority: 'medium',
      icon: 'schedule',
    })
  }

  const reservations = availableDevices.map(d => getReservation(d, now)).filter(reservation => reservation !== null)
  if (reservations.length > 0) {
    const expiredCount = reservations.filter(reservation => reservation.expired).length
    alerts.push({
      id: 'reservations',
      title: 'Reservas',
      count: reservations.length,
      highlight: expiredCount > 0 ? `${expiredCount} ${expiredCount === 1 ? 'reserva vencida' : 'reservas vencidas'} sin liberar` : undefined,
      description: `${reservations.length} ${reservations.length === 1 ? 'dispositivo reservado' : 'dispositivos reservados'}`,
      href: '/admin/stock?estado=reserved',
      actionLabel: 'Ver reservas',
      priority: expiredCount > 0 ? 'high' : 'medium',
      icon: 'bookmark',
    })
  }

  const finalWantedCount = pendingWantedCount ?? 0
  if (finalWantedCount > 0) {
    alerts.push({
      id: 'wanted-devices',
      title: 'Búsquedas de clientes',
      count: finalWantedCount,
      description: `${finalWantedCount} ${finalWantedCount === 1 ? 'búsqueda pendiente de contactar' : 'búsquedas pendientes de contactar'}`,
      href: '/admin/busquedas',
      actionLabel: 'Ver búsquedas',
      priority: 'medium',
      icon: 'saved_search',
    })
  }

  return (
    <AdminDashboard
      today={today}
      stock={devices ? { available: availableDevices.length, reserved: reservations.length } : null}
      finance={finance}
      lastReconciliation={reconciliations === undefined ? undefined : reconciliations[0] ?? null}
      recentActivities={recentActivities}
      alerts={alerts}
      uncheckedAlerts={uncheckedAlerts}
    />
  )
}
