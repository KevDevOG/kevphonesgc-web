import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows, IncompleteReadError } from '@/lib/supabase/fetch-all-rows'
import type { CapitalMovement, CashRows, Device, Expense, HistoricalSale, OpeningBalance, Sale } from './results'

export type Reconciliation = {
  id: string
  expected_cash: number
  actual_cash: number
  difference: number
  reconciliation_date: string
  note: string | null
  created_at: string
}

// Every loader uses the client it receives (the session of the administrator) and returns the
// whole list, or throws. A failed read must never become an empty list: it would change the cash.

/** Null only when the opening balance has really not been configured yet. */
export async function loadOpeningBalance(supabase: SupabaseClient): Promise<OpeningBalance | null> {
  const { data, error } = await supabase.from('financial_settings').select('opening_cash, opening_date').eq('id', 1).maybeSingle()
  if (error) throw new IncompleteReadError('financial_settings', 'query failed', error)
  // The row always exists (migration 012). Without it, the read was not allowed to see it.
  if (!data) throw new IncompleteReadError('financial_settings', 'missing row')
  return data.opening_cash === null || data.opening_date === null ? null : data
}

export const loadSales = (supabase: SupabaseClient) => fetchAllRows<Sale>('sales', () =>
  supabase.from('sales').select<string, Sale>('id, device_id, final_sale_price, sold_at, created_at', { count: 'exact' }))

export const loadDevices = (supabase: SupabaseClient) => fetchAllRows<Device>('devices', () =>
  supabase.from('devices').select<string, Device>('id, purchase_price, purchased_at, status, reserved_at, reserved_until, created_at, device_models(name)', { count: 'exact' }))

export const loadExpenses = (supabase: SupabaseClient) => fetchAllRows<Expense>('expenses', () =>
  supabase.from('expenses').select<string, Expense>('id, amount, expense_date, created_at, expense_categories(name)', { count: 'exact' }))

export const loadCapitalMovements = (supabase: SupabaseClient) => fetchAllRows<CapitalMovement>('capital_movements', () =>
  supabase.from('capital_movements').select<string, CapitalMovement>('id, movement_type, amount, movement_date, created_at', { count: 'exact' }))

export const loadHistoricalSales = (supabase: SupabaseClient) => fetchAllRows<HistoricalSale>('historical_sales', () =>
  supabase.from('historical_sales').select<string, HistoricalSale>('id, sale_date, sale_price, gross_profit', { count: 'exact' }))

/** Cash counts, newest first. */
export async function loadReconciliations(supabase: SupabaseClient): Promise<Reconciliation[]> {
  const rows = await fetchAllRows<Reconciliation>('cash_reconciliations', () =>
    supabase.from('cash_reconciliations').select<string, Reconciliation>('id, expected_cash, actual_cash, difference, reconciliation_date, note, created_at', { count: 'exact' }))
  return rows.sort((a, b) => b.reconciliation_date.localeCompare(a.reconciliation_date) || b.created_at.localeCompare(a.created_at))
}

/** Everything that moves the calculated cash. */
export async function loadCashRows(supabase: SupabaseClient): Promise<CashRows> {
  const [sales, devices, expenses, movements] = await Promise.all([
    loadSales(supabase), loadDevices(supabase), loadExpenses(supabase), loadCapitalMovements(supabase)
  ])
  return { sales, devices, expenses, movements }
}

/** Logs which read failed and why, without any row, amount or customer data. */
export function logReadError(page: string, error: unknown) {
  const cause = error instanceof IncompleteReadError ? error.cause as { code?: string } | undefined : undefined
  console.error(`[${page}] ${error instanceof Error ? error.message : 'unknown error'}`, { code: cause?.code ?? null })
}
