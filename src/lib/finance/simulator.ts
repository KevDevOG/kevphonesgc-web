// Tax simulator: what the business would earn as a self-employed activity in the Canary Islands.
// Everything here is hypothetical. It only reads the recorded figures: it never changes them, and
// the simulated taxes are never expenses. Recorded figures always come from `getMonthlyResults`,
// the same function as Inicio, so both can never show a different amount for the same concept.

import { getMonthlyResults, sumAmounts, type CashRows, type Expense, type HistoricalSale } from './results'

/** Nothing in the database says it today, so every recorded purchase is `unknown`. */
export type SellerType = 'private' | 'professional' | 'unknown'

type NumericSettings = {
  /**
   * Percentage. The general rate for movable goods in the Canary Islands is 5.5 %: article 31.1.d of
   * Decreto Legislativo 1/2009, as worded by Ley 9/2025. Checked in the BOE in December 2026.
   */
  itpRate: number
  /** Simulated taxable base, as a percentage of the purchase price. */
  itpBase: number
  /** Percentage of the profit to set aside. */
  irpfRate: number
  /** Euros per month. */
  selfEmployedFee: number
  /** Euros per month. */
  advisoryFee: number
  /** Net profit wanted per month. */
  monthlyGoal: number
  /** Money wanted per month after setting the warranty reserve aside. Independent of the other goal. */
  availableGoal: number
  /** Margin wanted per device, after ITP. */
  targetMargin: number
  /** Percentage of the purchases without tax information that are supposed to be from individuals. */
  privateShare: number
  /** Euros set aside for warranties per device sold. */
  warrantyReserve: number
  /** Percentage of the devices sold that break down within the warranty. */
  repairRate: number
  /** Euros per breakdown. */
  repairCost: number
  /** Percentage of the devices sold that are returned. */
  returnRate: number
  /** Value lost when selling a returned device again, as a percentage of its sale price. */
  returnDepreciation: number
}
export type SimulatorSettings = NumericSettings & {
  /** Whether breakdowns and returns are simulated. The warranty reserve does not depend on it. */
  simulateIncidents: boolean
}

/**
 * A purchase without tax information is not exempt: by default all of them pay ITP. The rates of
 * breakdowns and returns are only an example, so they do not count until they are turned on.
 */
export const DEFAULT_SETTINGS: SimulatorSettings = {
  itpRate: 5.5, itpBase: 100, irpfRate: 20, selfEmployedFee: 100, advisoryFee: 60, monthlyGoal: 1500, availableGoal: 1500, targetMargin: 100, privateShare: 100,
  warrantyReserve: 15, simulateIncidents: false, repairRate: 5, repairCost: 60, returnRate: 2, returnDepreciation: 15
}

export type Limits = { min: number; max: number }
export const SETTING_LIMITS: Record<keyof NumericSettings, Limits> = {
  itpRate: { min: 0, max: 30 }, itpBase: { min: 0, max: 300 }, irpfRate: { min: 0, max: 60 },
  selfEmployedFee: { min: 0, max: 5000 }, advisoryFee: { min: 0, max: 5000 }, monthlyGoal: { min: 0, max: 100_000 }, availableGoal: { min: 0, max: 100_000 },
  targetMargin: { min: 0, max: 10_000 }, privateShare: { min: 0, max: 100 },
  warrantyReserve: { min: 0, max: 1000 }, repairRate: { min: 0, max: 100 }, repairCost: { min: 0, max: 5000 },
  returnRate: { min: 0, max: 100 }, returnDepreciation: { min: 0, max: 100 }
}

export type Scenario = {
  /** Devices bought and sold in a month. */
  units: number
  purchasePrice: number
  salePrice: number
  /** Business expenses of a month, without the self-employed and advisory fees. */
  expenses: number
  /** Percentage of the purchases that pay ITP. */
  itpShare: number
}

export const DEFAULT_SCENARIO: Scenario = { units: 35, purchasePrice: 550, salePrice: 650, expenses: 400, itpShare: 100 }
export const SCENARIO_LIMITS: Record<keyof Scenario, Limits> = {
  units: { min: 0, max: 1000 }, purchasePrice: { min: 0, max: 20_000 }, salePrice: { min: 0, max: 20_000 },
  expenses: { min: 0, max: 100_000 }, itpShare: { min: 0, max: 100 }
}

/** Saved values that are missing or out of range go back to the default one, never to zero. */
function restore<T extends Record<string, number>>(saved: unknown, defaults: T, limits: Record<keyof T, Limits>): T {
  const values = (typeof saved === 'object' && saved !== null ? saved : {}) as Record<string, unknown>
  return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => {
    const value = values[key]
    return [key, typeof value === 'number' && value >= limits[key].min && value <= limits[key].max ? value : fallback]
  })) as T
}
export function restoreSettings(saved: unknown): SimulatorSettings {
  const { simulateIncidents, ...numbers } = DEFAULT_SETTINGS
  const value = (saved as Partial<SimulatorSettings> | null | undefined)?.simulateIncidents
  return { ...restore<NumericSettings>(saved, numbers, SETTING_LIMITS), simulateIncidents: typeof value === 'boolean' ? value : simulateIncidents }
}
export function restoreScenario(saved: unknown): Scenario {
  const scenario = restore(saved, DEFAULT_SCENARIO, SCENARIO_LIMITS)
  return { ...scenario, units: Math.round(scenario.units) }
}

// ------------------------------------------------------------------
// Amounts: always whole cents. The small margin absorbs the error of the decimals (1.005 * 100).
// ------------------------------------------------------------------
const toCents = (amount: number) => Math.round(Number(amount) * 100 + (amount < 0 ? -1e-6 : 1e-6))
const round = (amount: number) => toCents(amount) / 100

/** ITP per euro of purchase price. */
const getItpFactor = (settings: SimulatorSettings, share: number) => settings.itpBase * settings.itpRate * share / 1_000_000

const getShare = (seller: SellerType, settings: SimulatorSettings) =>
  seller === 'private' ? 100 : seller === 'professional' ? 0 : settings.privateShare

/** ITP of a purchase. Without tax information, the part that corresponds to the supposed percentage. */
export const getItp = (price: number, seller: SellerType, settings: SimulatorSettings): number =>
  round(Number(price) * getItpFactor(settings, getShare(seller, settings)))

/** A loss has nothing to set aside. */
export const getIrpfReserve = (profit: number, settings: SimulatorSettings): number => round(Math.max(0, profit) * settings.irpfRate / 100)

/** Expected cost of breakdowns and returns. Zero unless they are being simulated. */
const getIncidentCosts = (units: number, revenue: number, settings: SimulatorSettings) => settings.simulateIncidents
  ? { repairs: round(units * settings.repairRate / 100 * settings.repairCost), depreciation: round(revenue * settings.returnRate / 100 * settings.returnDepreciation / 100) }
  : { repairs: 0, depreciation: 0 }

/**
 * From the profit after IRPF to the money available. The reserve is money set aside, not a cost, so
 * it never lowers the net profit. Breakdowns and returns are a cost, and the reserve pays them first:
 * only what is left of it is still set aside, so no euro is subtracted twice.
 *   available = profit after IRPF - max(reserve, breakdowns and returns)
 * They are a supposition, so they do not lower the IRPF reserve either.
 */
export function applyWarranty(profitAfterIrpf: number, units: number, revenue: number, settings: SimulatorSettings) {
  const { repairs, depreciation } = getIncidentCosts(units, revenue, settings)
  const incidents = sumAmounts([repairs, depreciation])
  const warrantyReserve = round(settings.warrantyReserve * units)
  const coveredByReserve = Math.min(incidents, warrantyReserve)
  const reserveLeft = sumAmounts([warrantyReserve, -coveredByReserve])
  const netProfit = sumAmounts([profitAfterIrpf, -incidents])
  return {
    repairs, depreciation, incidents, warrantyReserve, coveredByReserve, reserveLeft,
    /** Part of the breakdowns and returns that the reserve is not enough for. */
    beyondReserve: sumAmounts([incidents, -coveredByReserve]),
    netProfit, available: sumAmounts([netProfit, -reserveLeft])
  }
}
export type Warranty = ReturnType<typeof applyWarranty>

// ------------------------------------------------------------------
// Ledger: the recorded data that the simulator needs, and nothing else
// ------------------------------------------------------------------
export type SimulatorHistoricalSale = HistoricalSale & { purchase_date: string | null; purchase_price: number }

/** It goes to the browser, so it has no database ids, models, notes or customers. */
export type Ledger = {
  sales: (HistoricalSale & { seller: SellerType })[]
  /** Every device bought, sold or not. A trade-in is one more purchase, at its full price. */
  purchases: { day: string | null; price: number; seller: SellerType; sold: boolean }[]
  expenses: Expense[]
}

export type SimulatorRows = Pick<CashRows, 'sales' | 'devices' | 'expenses'> & { history: SimulatorHistoricalSale[] }

const cost = (sale: HistoricalSale) => sumAmounts([sale.sale_price, -sale.gross_profit])

export function buildLedger({ sales, devices, expenses, history }: SimulatorRows): Ledger {
  const deviceById = new Map(devices.map(device => [device.id, device]))
  const sold = new Set(sales.map(sale => sale.device_id))
  return {
    sales: [
      ...sales.map(sale => {
        const device = deviceById.get(sale.device_id)
        if (!device) throw new Error('A sale has no device')
        const price = Number(sale.final_sale_price)
        return { sale_date: sale.sold_at, sale_price: price, gross_profit: sumAmounts([price, -device.purchase_price]) }
      }),
      ...history.map(sale => ({ sale_date: sale.sale_date, sale_price: Number(sale.sale_price), gross_profit: Number(sale.gross_profit) }))
    ].map((sale, index) => ({ ...sale, id: String(index), seller: 'unknown' as const })),
    purchases: [
      ...devices.map(device => ({ day: device.purchased_at, price: Number(device.purchase_price), sold: sold.has(device.id) })),
      ...history.map(sale => ({ day: sale.purchase_date, price: Number(sale.purchase_price), sold: true }))
    ].map(purchase => ({ ...purchase, seller: 'unknown' as const })),
    expenses: expenses.map((expense, index) => ({ id: String(index), amount: Number(expense.amount), expense_date: expense.expense_date, created_at: '', expense_categories: null }))
  }
}

const getResults = (ledger: Pick<Ledger, 'sales' | 'expenses'>) =>
  getMonthlyResults({ sales: [], devices: [], expenses: ledger.expenses, history: ledger.sales })

/** Whether the ledger gives, month by month, exactly the results that Inicio shows. */
export function matchesFinance(ledger: Ledger, rows: SimulatorRows): boolean {
  const expected = getMonthlyResults(rows)
  const results = getResults(ledger)
  return expected.size === results.size && [...expected].every(([month, value]) => {
    const own = results.get(month)
    return own !== undefined && (Object.keys(value) as (keyof typeof value)[]).every(key => value[key] === own[key])
  })
}

// ------------------------------------------------------------------
// Periods. Days are YYYY-MM-DD and both limits are included.
// ------------------------------------------------------------------
export type DayRange = { from: string; to: string }

const pad = (value: number) => String(value).padStart(2, '0')
const getDaysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
export const getMonthRange = (month: string): DayRange => ({ from: `${month}-01`, to: `${month}-${getDaysInMonth(month)}` })
export const getYearRange = (year: number): DayRange => ({ from: `${year}-01-01`, to: `${year}-12-31` })
export const getQuarterRange = (year: number, quarter: number): DayRange =>
  ({ from: `${year}-${pad(quarter * 3 - 2)}-01`, to: getMonthRange(`${year}-${pad(quarter * 3)}`).to })

export function addMonths(month: string, count: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count
  return `${Math.floor(index / 12)}-${pad(index % 12 + 1)}`
}

/** Months (YYYY-MM) touched by a range. */
export function getMonths({ from, to }: DayRange): string[] {
  const months: string[] = []
  for (let month = from.slice(0, 7); month <= to.slice(0, 7); month = addMonths(month, 1)) months.push(month)
  return months
}

/** First month with any record. Before it there was no activity, so there is nothing to pay. */
export function getFirstMonth(ledger: Ledger): string | null {
  const days = [
    ...ledger.sales.map(sale => sale.sale_date), ...ledger.expenses.map(expense => expense.expense_date),
    ...ledger.purchases.flatMap(purchase => purchase.day ?? [])
  ]
  return days.length ? days.reduce((first, day) => day < first ? day : first).slice(0, 7) : null
}

/**
 * Monthly fees of a range: one per whole month, the current one included, and the part of the days
 * in an incomplete month. Months before the activity or after today do not count.
 */
export function getFeeMonths(range: DayRange, firstMonth: string | null, today: string): number {
  if (!firstMonth || range.from > range.to) return 0
  const start = range.from.slice(0, 7) > firstMonth ? range.from.slice(0, 7) : firstMonth
  const end = range.to.slice(0, 7) < today.slice(0, 7) ? range.to.slice(0, 7) : today.slice(0, 7)
  if (start > end) return 0
  return getMonths({ from: start, to: end }).reduce((total, month) => {
    const whole = getMonthRange(month)
    const from = range.from > whole.from ? range.from : whole.from
    const to = range.to < whole.to ? range.to : whole.to
    return total + (Number(to.slice(8)) - Number(from.slice(8)) + 1) / getDaysInMonth(month)
  }, 0)
}

// ------------------------------------------------------------------
// Historical simulation
// ------------------------------------------------------------------
const isWithin = (day: string, { from, to }: DayRange) => day >= from && day <= to

export function simulatePeriod(ledger: Ledger, range: DayRange, settings: SimulatorSettings, today: string) {
  const sales = ledger.sales.filter(sale => isWithin(sale.sale_date, range))
  const months = [...getResults({ sales, expenses: ledger.expenses.filter(expense => isWithin(expense.expense_date, range)) }).values()]
  const total = (key: 'revenue' | 'grossProfit' | 'expenses' | 'netProfit') => sumAmounts(months.map(month => month[key]))

  const units = months.reduce((sum, month) => sum + month.units, 0)
  const revenue = total('revenue'), grossProfit = total('grossProfit'), recordedProfit = total('netProfit')
  const feeMonths = getFeeMonths(range, getFirstMonth(ledger), today)
  // Only the ITP of the devices sold is a cost of the period. The one of the stock waits for its sale
  const itp = sumAmounts(sales.map(sale => getItp(cost(sale), sale.seller, settings)))
  const selfEmployedFee = round(settings.selfEmployedFee * feeMonths)
  const advisoryFee = round(settings.advisoryFee * feeMonths)
  const profitBeforeIrpf = sumAmounts([recordedProfit, -itp, -selfEmployedFee, -advisoryFee])
  const irpf = getIrpfReserve(profitBeforeIrpf, settings)
  const warranty = applyWarranty(sumAmounts([profitBeforeIrpf, -irpf]), units, revenue, settings)
  return {
    units, revenue, cost: sumAmounts([revenue, -grossProfit]), grossProfit, expenses: total('expenses'), recordedProfit,
    averageMargin: units ? round(grossProfit / units) : null,
    feeMonths, itp, selfEmployedFee, advisoryFee, profitBeforeIrpf, irpf, ...warranty,
    difference: sumAmounts([warranty.netProfit, -recordedProfit]),
    goal: round(settings.monthlyGoal * feeMonths), availableGoal: round(settings.availableGoal * feeMonths),
    /** Devices sold whose seller is known, for telling data from suppositions. */
    knownSellers: sales.filter(sale => sale.seller !== 'unknown').length
  }
}
export type PeriodSimulation = ReturnType<typeof simulatePeriod>

/** Purchases of a range, sold or not, and the ITP they would have generated when buying. */
export function getPurchases(ledger: Ledger, range: DayRange, settings: SimulatorSettings) {
  const purchases = ledger.purchases.filter(purchase => purchase.day !== null && isWithin(purchase.day, range))
  return {
    units: purchases.length,
    amount: sumAmounts(purchases.map(purchase => purchase.price)),
    itp: sumAmounts(purchases.map(purchase => getItp(purchase.price, purchase.seller, settings)))
  }
}

/** Devices waiting to be sold. Their ITP would already be generated, but it is not a cost yet. */
export function getStock(ledger: Ledger, settings: SimulatorSettings) {
  const stock = ledger.purchases.filter(purchase => !purchase.sold)
  return {
    units: stock.length,
    amount: sumAmounts(stock.map(purchase => purchase.price)),
    itp: sumAmounts(stock.map(purchase => getItp(purchase.price, purchase.seller, settings)))
  }
}

/** Monthly average of the last whole months (three at most), to start a forecast from real data. */
export function getRecentScenario(ledger: Ledger, today: string): { scenario: Omit<Scenario, 'itpShare'>; months: string[] } | null {
  const first = getFirstMonth(ledger)
  const months = [-3, -2, -1].map(count => addMonths(today.slice(0, 7), count)).filter(month => first !== null && month >= first)
  if (!months.length) return null
  const period = simulatePeriod(ledger, { from: getMonthRange(months[0]).from, to: getMonthRange(months[months.length - 1]).to }, DEFAULT_SETTINGS, today)
  if (!period.units) return null
  return {
    months,
    scenario: {
      units: Math.round(period.units / months.length), purchasePrice: round(period.cost / period.units),
      salePrice: round(period.revenue / period.units), expenses: round(period.expenses / months.length)
    }
  }
}

// ------------------------------------------------------------------
// Forecast
// ------------------------------------------------------------------
/** A month that buys and sells the same devices, and the year made of twelve of them. */
export function simulateForecast(scenario: Scenario, settings: SimulatorSettings) {
  const fees = sumAmounts([settings.selfEmployedFee, settings.advisoryFee])
  const fixedCosts = sumAmounts([scenario.expenses, fees])
  const unitMargin = sumAmounts([scenario.salePrice, -scenario.purchasePrice])
  const unitItp = scenario.purchasePrice * getItpFactor(settings, scenario.itpShare)

  const simulate = (units: number) => {
    const grossProfit = round(unitMargin * units)
    const itp = round(unitItp * units)
    const profitBeforeIrpf = sumAmounts([grossProfit, -itp, -fixedCosts])
    const irpf = getIrpfReserve(profitBeforeIrpf, settings)
    return {
      units, grossProfit, itp, profitBeforeIrpf, irpf,
      ...applyWarranty(sumAmounts([profitBeforeIrpf, -irpf]), units, round(scenario.salePrice * units), settings)
    }
  }

  /** What each device adds before and after IRPF, breakdowns and returns. */
  const contribution = unitMargin - unitItp
  const afterIrpf = 1 - settings.irpfRate / 100
  const unitIncidents = settings.simulateIncidents
    ? settings.repairRate / 100 * settings.repairCost + scenario.salePrice * settings.returnRate / 100 * settings.returnDepreciation / 100 : 0
  // The reserve pays the incidents first, so each device only takes the larger of the two
  const unitCosts = { netProfit: unitIncidents, available: Math.max(unitIncidents, settings.warrantyReserve) }

  /** Fewest devices that reach a target, never negative. Null when selling more never gets there. */
  const getUnitsFor = (target: number, amount: keyof typeof unitCosts): number | null => {
    if (simulate(0)[amount] >= target) return 0
    const left = contribution * afterIrpf - unitCosts[amount]
    if (left <= 0) return null
    let units = Math.max(0, Math.floor((target + fixedCosts * afterIrpf) / left) - 1)
    // A few steps at most, unless each device leaves less than a cent
    for (let step = 0; step < 1000; step++, units++) if (simulate(units)[amount] >= target) return units
    return null
  }

  const month = simulate(scenario.units)
  const revenue = round(scenario.salePrice * scenario.units)
  const purchases = round(scenario.purchasePrice * scenario.units)
  return {
    ...month, revenue, purchases, fees, unitMargin, unitItp: round(unitItp),
    capital: sumAmounts([purchases, month.itp]),
    annualRevenue: round(revenue * 12), annualNetProfit: round(month.netProfit * 12), annualAvailable: round(month.available * 12),
    unitsForGoal: getUnitsFor(settings.monthlyGoal, 'netProfit'), unitsForAvailableGoal: getUnitsFor(settings.availableGoal, 'available'),
    breakEvenUnits: getUnitsFor(0, 'netProfit'),
    /** Where the IRPF reserve starts, which changes how much each device adds. */
    irpfUnits: contribution > 0 ? Math.ceil(fixedCosts / contribution) : null,
    simulate
  }
}
export type Forecast = ReturnType<typeof simulateForecast>

// ------------------------------------------------------------------
// Calculator for one device
// ------------------------------------------------------------------
export type DeviceInput = {
  purchasePrice: number
  salePrice: number
  seller: SellerType
  /** Taxable base of the ITP when it is not the purchase price. Null: the one of the settings. */
  taxBase: number | null
}

export function calculateDevice({ purchasePrice, salePrice, seller, taxBase }: DeviceInput, settings: SimulatorSettings) {
  const share = getShare(seller, settings)
  const factor = getItpFactor(settings, share)
  const getDeviceItp = (price: number) => taxBase === null ? round(price * factor) : round(taxBase * settings.itpRate * share / 10_000)
  const itp = getDeviceItp(purchasePrice)
  const grossMargin = sumAmounts([salePrice, -purchasePrice])
  const marginAfterItp = sumAmounts([grossMargin, -itp])
  const irpf = getIrpfReserve(marginAfterItp, settings)

  // (sale price - target margin) / (1 + ITP). Another base does not depend on the price, so its ITP is just subtracted
  const available = salePrice - settings.targetMargin
  const reachesTarget = (price: number) => sumAmounts([salePrice, -price, -getDeviceItp(price)]) >= settings.targetMargin
  let maxPurchasePrice = Math.floor((taxBase === null ? available / (1 + factor) : available - itp) * 100 + 1e-6) / 100
  // The ITP is rounded to cents, so the exact limit can be one cent away
  if (!reachesTarget(maxPurchasePrice)) maxPurchasePrice = round(maxPurchasePrice - 0.01)
  else if (reachesTarget(round(maxPurchasePrice + 0.01))) maxPurchasePrice = round(maxPurchasePrice + 0.01)

  return {
    base: taxBase ?? round(purchasePrice * settings.itpBase / 100), share,
    grossMargin, itp, marginAfterItp, irpf,
    ...applyWarranty(sumAmounts([marginAfterItp, -irpf]), 1, salePrice, settings),
    /** Null when the sale price does not leave room for the target margin. */
    maxPurchasePrice: maxPurchasePrice > 0 ? maxPurchasePrice : null,
    minSalePrice: sumAmounts([purchasePrice, itp, settings.targetMargin]),
    reachesTarget: marginAfterItp >= settings.targetMargin
  }
}

/** The same device bought from an individual, with ITP, and from a professional not subject to it. */
export function compareSellers(input: Omit<DeviceInput, 'seller'>, settings: SimulatorSettings) {
  const individual = calculateDevice({ ...input, seller: 'private' }, settings)
  const professional = calculateDevice({ ...input, seller: 'professional' }, settings)
  return {
    individual, professional,
    /** Price of a professional that costs the same as buying from the individual and paying the ITP. */
    equivalentPrice: sumAmounts([input.purchasePrice, individual.itp])
  }
}

// ------------------------------------------------------------------
// Informative calendar
// ------------------------------------------------------------------
export type CalendarState = 'inactive' | 'recorded' | 'current' | 'forecast'

/**
 * What would have to be set aside each month of a year. Past months use the recorded data and the
 * following ones, the forecast. Two different views of the ITP that must never be added together:
 * `purchasesItp`, generated by the devices bought in the month, and `soldItp`, the cost of the ones sold.
 */
export function getTaxCalendar(ledger: Ledger, year: number, settings: SimulatorSettings, scenario: Scenario, today: string) {
  const current = today.slice(0, 7)
  const firstMonth = getFirstMonth(ledger) ?? current
  const forecast = simulateForecast(scenario, settings)

  const months = getMonths(getYearRange(year)).map(month => {
    const state: CalendarState = month > current ? 'forecast' : month < firstMonth ? 'inactive' : month === current ? 'current' : 'recorded'
    if (state === 'forecast') {
      return {
        month, state, selfEmployedFee: settings.selfEmployedFee, advisoryFee: settings.advisoryFee,
        purchases: scenario.units, purchasesItp: forecast.itp, soldItp: forecast.itp, profitBeforeIrpf: forecast.profitBeforeIrpf
      }
    }
    const period = simulatePeriod(ledger, getMonthRange(month), settings, today)
    const purchases = getPurchases(ledger, getMonthRange(month), settings)
    return {
      month, state, selfEmployedFee: period.selfEmployedFee, advisoryFee: period.advisoryFee,
      purchases: purchases.units, purchasesItp: purchases.itp, soldItp: period.itp, profitBeforeIrpf: period.profitBeforeIrpf
    }
  })

  // Accumulated since January, so a loss lowers the reserve of the following quarters of the year
  let accumulated = 0, reserved = 0
  const quarters = [1, 2, 3, 4].map(quarter => {
    const own = months.slice(quarter * 3 - 3, quarter * 3)
    accumulated = sumAmounts([accumulated, ...own.map(month => month.profitBeforeIrpf)])
    const reserve = Math.max(0, sumAmounts([getIrpfReserve(accumulated, settings), -reserved]))
    reserved = sumAmounts([reserved, reserve])
    const state: CalendarState = own.every(month => month.state === 'inactive') ? 'inactive'
      : own.some(month => month.state === 'forecast') ? 'forecast' : own.some(month => month.state === 'current') ? 'current' : 'recorded'
    return { quarter, state, profitBeforeIrpf: sumAmounts(own.map(month => month.profitBeforeIrpf)), accumulated, reserve }
  })

  const rows = months.map((month, index) => {
    const irpf = index % 3 === 2 ? quarters[(index - 2) / 3].reserve : 0
    return { ...month, irpf, total: sumAmounts([month.selfEmployedFee, month.advisoryFee, month.purchasesItp, irpf]) }
  })
  const total = (key: 'selfEmployedFee' | 'advisoryFee' | 'purchasesItp' | 'soldItp' | 'irpf' | 'total') => sumAmounts(rows.map(row => row[key]))
  return {
    months: rows, quarters,
    totals: {
      selfEmployedFee: total('selfEmployedFee'), advisoryFee: total('advisoryFee'), purchasesItp: total('purchasesItp'),
      soldItp: total('soldItp'), irpf: total('irpf'), total: total('total')
    },
    /** Devices without purchase date cannot be placed in any month. */
    undatedPurchases: ledger.purchases.filter(purchase => purchase.day === null).length
  }
}
export type TaxCalendar = ReturnType<typeof getTaxCalendar>
