import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { AdminPageShell } from '@/components/admin/layout/AdminPageShell'
import { AdminPageHeader } from '@/components/admin/layout/AdminPageHeader'
import { AdminDashboard, type DashboardAlert } from '@/components/admin/dashboard/AdminDashboard'
import { getStockAge } from '@/lib/stock-age'
import { getReservation } from '@/lib/devices/reservation'
import { getOverdueCutoff } from '@/lib/sale-requests/age'

export const metadata = {
  title: 'KevPhonesGC Admin - Resumen'
}

export default async function AdminPage() {
  const supabase = await createClient()

  const { data: user } = await supabase.auth.getUser()
  if (!user.user || user.user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    redirect('/admin/login')
  }

  // 1. Fetch financial settings
  const { data: finSettings } = await supabase
    .from('financial_settings')
    .select('*')
    .eq('id', 1)
    .single()

  const openingCash = finSettings?.opening_cash
  const openingDateStr = finSettings?.opening_date
  
  if (openingCash === undefined || openingCash === null || !openingDateStr) {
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

  const openingDate = new Date(openingDateStr).getTime()

  // 2. Fetch all data
  const [
    { data: sales },
    { data: devices },
    { data: expenses },
    { data: capitalMovements },
    { data: historicalSales },
    { count: pendingWantedCount },
    { count: pendingSaleRequestsCount },
    { count: overdueSaleRequestsCount }
  ] = await Promise.all([
    supabase.from('sales').select('id, device_id, final_sale_price, sold_at, created_at'),
    supabase.from('devices').select('id, purchase_price, purchased_at, status, reserved_at, reserved_until, created_at, device_models(name)'),
    supabase.from('expenses').select('id, category_id, amount, expense_date, created_at, expense_categories(name)'),
    supabase.from('capital_movements').select('id, movement_type, amount, movement_date, created_at'),
    supabase.from('historical_sales').select('id, product_name, purchase_date, purchase_price, sale_date, sale_price, gross_profit, created_at'),
    supabase.from('wanted_devices').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('sale_requests').select('id', { count: 'exact', head: true }).eq('status', 'new'),
    supabase.from('sale_requests').select('id', { count: 'exact', head: true }).eq('status', 'new').lt('updated_at', getOverdueCutoff().toISOString())
  ])

  // Parse arrays
  const salesArr = sales || []
  const devicesArr = devices || []
  const expensesArr = expenses || []
  const capArr = capitalMovements || []
  const histSalesArr = historicalSales || []

  // Device Map for easy lookup
  const deviceMap = new Map()
  devicesArr.forEach(d => deviceMap.set(d.id, d))

  // ------------------------------------------------------------------
  // EXPECTED CASH
  // ------------------------------------------------------------------
  let expectedCash = Number(openingCash)

  // + sales_since_opening
  const salesSinceOpening = salesArr.filter(s => new Date(s.sold_at).getTime() >= openingDate)
  expectedCash += salesSinceOpening.reduce((sum, s) => sum + Number(s.final_sale_price), 0)

  // - device_purchases_since_opening
  const purchasesSinceOpening = devicesArr.filter(d => new Date(d.purchased_at).getTime() >= openingDate)
  expectedCash -= purchasesSinceOpening.reduce((sum, d) => sum + Number(d.purchase_price), 0)

  // - expenses_since_opening
  const expensesSinceOpening = expensesArr.filter(e => new Date(e.expense_date).getTime() >= openingDate)
  expectedCash -= expensesSinceOpening.reduce((sum, e) => sum + Number(e.amount), 0)

  // Capital movements
  const capSinceOpening = capArr.filter(c => new Date(c.movement_date).getTime() >= openingDate)
  capSinceOpening.forEach(c => {
    const amt = Number(c.amount)
    if (c.movement_type === 'contribution' || c.movement_type === 'adjustment') {
      expectedCash += amt
    } else if (c.movement_type === 'withdrawal') {
      expectedCash -= amt
    }
  })

  // ------------------------------------------------------------------
  // STOCK CAPITAL
  // ------------------------------------------------------------------
  const availableStockCount = devicesArr.filter(d => d.status === 'available').length
  const stockCapital = devicesArr
    .filter(d => d.status === 'available')
    .reduce((sum, d) => sum + Number(d.purchase_price), 0)

  const totalCapital = expectedCash + stockCapital
  const soldTotalCount = salesArr.length

  // ------------------------------------------------------------------
  // CURRENT MONTH
  // ------------------------------------------------------------------
  const now = new Date()
  const currentYear = now.getFullYear()
  const currentMonth = now.getMonth()

  const monthsEs = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
  const monthLabel = `${monthsEs[currentMonth]} ${currentYear}`

  const currentMonthSales = salesArr.filter(s => {
    const d = new Date(s.sold_at)
    return d.getFullYear() === currentYear && d.getMonth() === currentMonth
  })
  
  const currentMonthHistSales = histSalesArr.filter(s => {
    const d = new Date(s.sale_date)
    return d.getFullYear() === currentYear && d.getMonth() === currentMonth
  })

  const monthlySalesRevenue = currentMonthSales.reduce((sum, s) => sum + Number(s.final_sale_price), 0) +
                              currentMonthHistSales.reduce((sum, s) => sum + Number(s.sale_price), 0)
                              
  const monthlySoldCount = currentMonthSales.length + currentMonthHistSales.length

  let monthlyOperationProfit = 0
  currentMonthSales.forEach(s => {
    const dev = deviceMap.get(s.device_id)
    if (dev) {
      monthlyOperationProfit += (Number(s.final_sale_price) - Number(dev.purchase_price))
    }
  })
  
  currentMonthHistSales.forEach(s => {
    monthlyOperationProfit += Number(s.gross_profit)
  })

  const currentMonthExpenses = expensesArr.filter(e => {
    const d = new Date(e.expense_date)
    return d.getFullYear() === currentYear && d.getMonth() === currentMonth
  })
  const monthlyExpenses = currentMonthExpenses.reduce((sum, e) => sum + Number(e.amount), 0)

  const monthlyFinalProfit = monthlyOperationProfit - monthlyExpenses

  // ------------------------------------------------------------------
  // PROFIT EVOLUTION (Last 6 months)
  // ------------------------------------------------------------------
  const profitEvolution = []
  for (let i = 5; i >= 0; i--) {
    let d = new Date(currentYear, currentMonth - i, 1)
    let y = d.getFullYear()
    let m = d.getMonth()
    
    let mSales = salesArr.filter(s => {
      const sd = new Date(s.sold_at)
      return sd.getFullYear() === y && sd.getMonth() === m
    })
    
    let mHistSales = histSalesArr.filter(s => {
      const sd = new Date(s.sale_date)
      return sd.getFullYear() === y && sd.getMonth() === m
    })
    
    let mOpProfit = 0
    mSales.forEach(s => {
      const dev = deviceMap.get(s.device_id)
      if (dev) mOpProfit += (Number(s.final_sale_price) - Number(dev.purchase_price))
    })
    
    mHistSales.forEach(s => {
      mOpProfit += Number(s.gross_profit)
    })
    
    let mExps = expensesArr.filter(e => {
      const ed = new Date(e.expense_date)
      return ed.getFullYear() === y && ed.getMonth() === m
    })
    let mExpsTotal = mExps.reduce((sum, e) => sum + Number(e.amount), 0)
    
    profitEvolution.push({
      label: monthsEs[m].substring(0, 3), // Jul, Ago, Sep...
      profit: mOpProfit - mExpsTotal,
      isCurrent: i === 0
    })
  }

  // ------------------------------------------------------------------
  // RECENT ACTIVITY (6 most recent)
  // ------------------------------------------------------------------
  let allActivities: any[] = []

  salesArr.forEach(s => {
    const dev = deviceMap.get(s.device_id)
    const devName = Array.isArray((dev as any)?.device_models) ? (dev as any)?.device_models[0]?.name : (dev as any)?.device_models?.name
    allActivities.push({
      type: 'sale',
      dateStr: s.sold_at, // Use business date for sorting conceptually, or created_at
      timestamp: new Date(s.created_at).getTime(),
      title: `Venta: ${devName || 'Dispositivo'}`,
      amount: Number(s.final_sale_price),
      sign: '+'
    })
  })

  devicesArr.forEach(d => {
    const devName = Array.isArray((d as any).device_models) ? (d as any).device_models[0]?.name : (d as any).device_models?.name
    allActivities.push({
      type: 'purchase',
      dateStr: d.purchased_at,
      timestamp: new Date(d.created_at).getTime(),
      title: `Compra: ${devName || 'Dispositivo'}`,
      amount: Number(d.purchase_price),
      sign: '-'
    })
  })

  expensesArr.forEach(e => {
    const catName = Array.isArray((e as any).expense_categories) ? (e as any).expense_categories[0]?.name : (e as any).expense_categories?.name
    allActivities.push({
      type: 'expense',
      dateStr: e.expense_date,
      timestamp: new Date(e.created_at).getTime(),
      title: `Gasto: ${catName || 'General'}`,
      amount: Number(e.amount),
      sign: '-'
    })
  })

  capArr.forEach(c => {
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
  const recentActivities = allActivities.slice(0, 6)

  // ------------------------------------------------------------------
  // OPERATIONAL ALERTS
  // ------------------------------------------------------------------
  const availableDevices = devicesArr.filter(d => d.status === 'available')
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

  const reservations = availableDevices.map(d => getReservation(d)).filter(reservation => reservation !== null)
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
    <>
      <AdminDashboard 
        expectedCash={expectedCash}
        stockCapital={stockCapital}
        totalCapital={totalCapital}
        monthLabel={monthLabel}
        monthlySalesRevenue={monthlySalesRevenue}
        monthlySoldCount={monthlySoldCount}
        monthlyOperationProfit={monthlyOperationProfit}
        monthlyExpenses={monthlyExpenses}
        monthlyFinalProfit={monthlyFinalProfit}
        availableStockCount={availableStockCount}
        reservedCount={reservations.length}
        profitEvolution={profitEvolution}
        recentActivities={recentActivities}
        alerts={alerts}
      />
    </>
  )
}
