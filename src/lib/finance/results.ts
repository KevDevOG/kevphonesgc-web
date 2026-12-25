// Financial figures of the business. Inicio and Finanzas use these same functions, so they can
// never show a different amount for the same concept. Every business date is a calendar day
// (YYYY-MM-DD) and is compared as text: no time zone can move a sale to another month.

export type Sale = { id: string; device_id: string; final_sale_price: number; sold_at: string; created_at: string }
export type Device = {
  id: string
  purchase_price: number
  purchased_at: string
  status: string
  reserved_at: string | null
  reserved_until: string | null
  created_at: string
  device_models: { name: string } | { name: string }[] | null
}
export type Expense = {
  id: string
  amount: number
  expense_date: string
  created_at: string
  expense_categories: { name: string } | { name: string }[] | null
}
export type CapitalMovement = { id: string; movement_type: string; amount: number; movement_date: string; created_at: string }
export type HistoricalSale = { id: string; sale_date: string; sale_price: number; gross_profit: number }

export type CashRows = { sales: Sale[]; devices: Device[]; expenses: Expense[]; movements: CapitalMovement[] }
export type OpeningBalance = { opening_cash: number; opening_date: string }

const cents = (amount: number) => Math.round(Number(amount) * 100)

/** Adds amounts in whole cents, so that decimals never leave a difference of 0.00000001 EUR. */
export function sumAmounts(amounts: number[]): number {
  return amounts.reduce((total, amount) => total + cents(amount), 0) / 100
}

/** Compares amounts in whole cents: 0.1 + 0.2 and 0.3 are the same money. */
export const isSameAmount = (a: number, b: number) => cents(a) === cents(b)

/**
 * Calculated cash: opening cash plus everything that came in and out since the opening day.
 * It is not a cash count: only a reconciliation says how much money there really is.
 */
export function getCashBreakdown(opening: OpeningBalance, { sales, devices, expenses, movements }: CashRows) {
  const since = (day: string) => day >= opening.opening_date
  const capital = (type: string) =>
    sumAmounts(movements.filter(row => row.movement_type === type && since(row.movement_date)).map(row => row.amount))

  const openingCash = Number(opening.opening_cash)
  const salesTotal = sumAmounts(sales.filter(row => since(row.sold_at)).map(row => row.final_sale_price))
  const purchasesTotal = sumAmounts(devices.filter(row => since(row.purchased_at)).map(row => row.purchase_price))
  const expensesTotal = sumAmounts(expenses.filter(row => since(row.expense_date)).map(row => row.amount))
  const contributionsTotal = capital('contribution')
  const withdrawalsTotal = capital('withdrawal')
  const adjustmentsTotal = capital('adjustment')

  return {
    openingCash, salesTotal, purchasesTotal, expensesTotal, contributionsTotal, withdrawalsTotal, adjustmentsTotal,
    expectedCash: sumAmounts([openingCash, salesTotal, -purchasesTotal, -expensesTotal, contributionsTotal, -withdrawalsTotal, adjustmentsTotal])
  }
}

export type CashBreakdown = ReturnType<typeof getCashBreakdown>

/** Unsold stock at purchase price: published, hidden and reserved devices. */
export function getStockCapital(devices: Pick<Device, 'status' | 'purchase_price'>[]): number {
  return sumAmounts(devices.filter(device => device.status === 'available').map(device => device.purchase_price))
}

export type MonthResult = { units: number; revenue: number; grossProfit: number; expenses: number; netProfit: number }
/** Results by month (YYYY-MM). A month without records is not in the map. */
export type MonthlyResults = Map<string, MonthResult>

const EMPTY_MONTH: MonthResult = { units: 0, revenue: 0, grossProfit: 0, expenses: 0, netProfit: 0 }

export const getMonth = (results: MonthlyResults, month: string) => results.get(month) ?? EMPTY_MONTH

/**
 * Sales (current and historical) and business expenses by month. Capital movements never take part:
 * contributing or withdrawing money is neither profit nor an expense.
 */
export function getMonthlyResults({ sales, devices, expenses, history }: Pick<CashRows, 'sales' | 'devices' | 'expenses'> & { history: HistoricalSale[] }): MonthlyResults {
  const costs = new Map(devices.map(device => [device.id, device.purchase_price]))
  const months = new Map<string, { units: number; revenue: number; gross: number; expenses: number }>()
  const month = (day: string) => {
    const key = day.slice(0, 7)
    if (!months.has(key)) months.set(key, { units: 0, revenue: 0, gross: 0, expenses: 0 })
    return months.get(key)!
  }
  const addSale = (day: string, price: number, profit: number) => {
    const entry = month(day)
    entry.units++
    entry.revenue += cents(price)
    entry.gross += profit
  }

  for (const sale of sales) {
    const cost = costs.get(sale.device_id)
    // Without its cost the profit would be wrong, and leaving the sale out would hide it
    if (cost === undefined) throw new Error('A sale has no device')
    addSale(sale.sold_at, sale.final_sale_price, cents(sale.final_sale_price) - cents(cost))
  }
  for (const sale of history) addSale(sale.sale_date, sale.sale_price, cents(sale.gross_profit))
  for (const expense of expenses) month(expense.expense_date).expenses += cents(expense.amount)

  return new Map([...months].map(([key, entry]) => [key, {
    units: entry.units,
    revenue: entry.revenue / 100,
    grossProfit: entry.gross / 100,
    expenses: entry.expenses / 100,
    netProfit: (entry.gross - entry.expenses) / 100
  }]))
}
