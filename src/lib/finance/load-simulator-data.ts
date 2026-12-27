import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from '@/lib/supabase/fetch-all-rows'
import { loadDevices, loadExpenses, loadSales } from './load-finance-data'
import { buildLedger, matchesFinance, type Ledger, type SimulatorHistoricalSale } from './simulator'

/** Same rows as `loadHistoricalSales`, with the purchase, which only the simulator needs. */
const loadHistory = (supabase: SupabaseClient) => fetchAllRows<SimulatorHistoricalSale>('historical_sales', () =>
  supabase.from('historical_sales').select<string, SimulatorHistoricalSale>('id, sale_date, sale_price, gross_profit, purchase_date, purchase_price', { count: 'exact' }))

/** Only reads. It throws when a read is incomplete or the results are not exactly the ones of Inicio. */
export async function loadSimulatorLedger(supabase: SupabaseClient): Promise<Ledger> {
  const [sales, devices, expenses, history] = await Promise.all([
    loadSales(supabase), loadDevices(supabase), loadExpenses(supabase), loadHistory(supabase)
  ])
  const rows = { sales, devices, expenses, history }
  const ledger = buildLedger(rows)
  if (!matchesFinance(ledger, rows)) throw new Error('The simulator does not match the financial results')
  return ledger
}
