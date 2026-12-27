// Tax simulator: every figure is hypothetical and must start from the same results as Inicio.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { describe, test } from 'node:test'

// The simulator reuses `results.ts`, imported without extension like in the rest of the project
registerHooks({ resolve: (specifier, context, next) => next(specifier === './results' ? './results.ts' : specifier, context) })
const { getCashBreakdown, getMonth, getMonthlyResults, getStockCapital, sumAmounts } = await import('../src/lib/finance/results.ts')
const {
  addMonths, applyWarranty, buildLedger, calculateDevice, compareSellers, DEFAULT_SCENARIO, DEFAULT_SETTINGS, getFeeMonths, getItp, getMonthRange, getPurchases,
  getQuarterRange, getRecentScenario, getStock, getTaxCalendar, getYearRange, matchesFinance, restoreScenario, restoreSettings,
  simulateForecast, simulatePeriod
} = await import('../src/lib/finance/simulator.ts')

const TODAY = '2026-12-15'
const settings = (changes = {}) => ({ ...DEFAULT_SETTINGS, ...changes })
const device = (id, purchase_price, purchased_at, status = 'available') => ({ id, purchase_price, purchased_at, status })
const sale = (device_id, final_sale_price, sold_at) => ({ id: `s-${device_id}`, device_id, final_sale_price, sold_at })
const expense = (amount, expense_date) => ({ id: `e-${expense_date}-${amount}`, amount, expense_date })
const historical = (id, purchase_price, sale_price, sale_date, purchase_date = sale_date) =>
  ({ id, purchase_price, sale_price, gross_profit: sale_price - purchase_price, sale_date, purchase_date })
const rows = (data = {}) => ({ sales: [], devices: [], expenses: [], history: [], ...data })
const simulate = (data, range, changes, today = TODAY) => simulatePeriod(buildLedger(rows(data)), range, settings(changes), today)

/** 35 devices of 550 EUR sold at 650, and 400 EUR of expenses, in October 2026. */
const reference = rows({
  devices: Array.from({ length: 35 }, (_, index) => device(`d${index}`, 550, '2026-10-02', 'sold')),
  sales: Array.from({ length: 35 }, (_, index) => sale(`d${index}`, 650, '2026-10-20')),
  expenses: [expense(400, '2026-10-05')]
})
/** Two months with historical and current sales, decimals, a loss, a trade-in and stock. */
const mixed = rows({
  history: [historical('h1', 400.1, 455.55, '2026-08-20', '2026-07-30'), historical('h2', 650, 250, '2026-08-31')],
  devices: [device('a', 300.33, '2026-09-02', 'sold'), device('b', 500, '2026-09-28', 'sold'), device('in', 200, '2026-10-10'), device('stock', 80.05, '2026-10-12')],
  sales: [sale('a', 420.2, '2026-09-10'), sale('b', 650, '2026-10-10')],
  expenses: [expense(30.15, '2026-08-01'), expense(50, '2026-10-31')]
})

describe('reference case: 1.505 EUR', () => {
  test('forecast', () => {
    const forecast = simulateForecast({ units: 35, purchasePrice: 550, salePrice: 650, expenses: 400, itpShare: 100 }, settings())
    assert.deepEqual(
      [forecast.revenue, forecast.purchases, forecast.grossProfit, forecast.itp, forecast.fees, forecast.profitBeforeIrpf, forecast.irpf, forecast.netProfit],
      [22750, 19250, 3500, 1058.75, 160, 1881.25, 376.25, 1505])
    assert.deepEqual([forecast.annualRevenue, forecast.annualNetProfit, forecast.capital], [273000, 18060, 20308.75])
    // 34 devices leave 1.449,20; 8 devices do not cover the fixed costs
    assert.deepEqual([forecast.unitsForGoal, forecast.breakEvenUnits], [35, 9])
    assert.ok(forecast.simulate(34).netProfit < 1500 && forecast.simulate(8).netProfit < 0 && forecast.simulate(9).netProfit >= 0)
  })

  test('the same month from recorded data gives the same amounts', () => {
    const period = simulate(reference, getMonthRange('2026-10'))
    assert.deepEqual(
      [period.units, period.revenue, period.cost, period.grossProfit, period.expenses, period.recordedProfit, period.averageMargin],
      [35, 22750, 19250, 3500, 400, 3100, 100])
    assert.deepEqual(
      [period.itp, period.selfEmployedFee, period.advisoryFee, period.profitBeforeIrpf, period.irpf, period.netProfit, period.difference],
      [1058.75, 100, 60, 1881.25, 376.25, 1505, -1595])
  })
})

describe('recorded figures are the ones of Finanzas', () => {
  test('every month matches getMonthlyResults, with historical and current sales counted once', () => {
    const ledger = buildLedger(mixed)
    assert.ok(matchesFinance(ledger, mixed))
    const results = getMonthlyResults(mixed)
    for (const month of ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']) {
      const own = simulatePeriod(ledger, getMonthRange(month), settings(), TODAY), expected = getMonth(results, month)
      assert.deepEqual([own.units, own.revenue, own.grossProfit, own.expenses, own.recordedProfit],
        [expected.units, expected.revenue, expected.grossProfit, expected.expenses, expected.netProfit], month)
    }
    const year = simulatePeriod(ledger, getYearRange(2026), settings(), TODAY)
    assert.equal(year.units, 4)
    assert.equal(year.recordedProfit, sumAmounts([...results.values()].map(month => month.netProfit)))
  })

  test('sales and stock match the cash of Finanzas, trade-in included', () => {
    const ledger = buildLedger(mixed)
    const cash = getCashBreakdown({ opening_cash: 0, opening_date: '2026-09-10' }, { ...mixed, movements: [] })
    assert.equal(simulatePeriod(ledger, { from: '2026-09-10', to: TODAY }, settings(), TODAY).revenue, cash.salesTotal)
    assert.deepEqual([getStock(ledger, settings()).units, getStock(ledger, settings()).amount], [2, getStockCapital(mixed.devices)])
    // The received device is a purchase at its full price; the one delivered, a sale at its full price
    assert.deepEqual(getPurchases(ledger, getMonthRange('2026-10'), settings()), { units: 2, amount: 280.05, itp: 15.4 })
  })

  test('a difference with Finanzas is detected, and a sale without its device is an error', () => {
    const ledger = buildLedger(mixed)
    assert.equal(matchesFinance({ ...ledger, sales: ledger.sales.slice(1) }, mixed), false)
    assert.equal(matchesFinance({ ...ledger, expenses: [] }, mixed), false)
    assert.throws(() => buildLedger(rows({ sales: [sale('missing', 1, TODAY)] })))
  })

  test('simulating changes nothing, and the ledger has no ids nor other data', () => {
    const before = structuredClone(mixed)
    const ledger = buildLedger({ ...mixed, devices: mixed.devices.map(row => ({ ...row, device_models: { name: 'secret' }, seller_client_id: 'secret' })) })
    simulatePeriod(ledger, getYearRange(2026), settings(), TODAY)
    getTaxCalendar(ledger, 2026, settings(), DEFAULT_SCENARIO, TODAY)
    assert.deepEqual(mixed, before)
    assert.doesNotMatch(JSON.stringify(ledger), /secret|s-a|"h1"/)
  })
})

describe('sellers', () => {
  test('professional purchases pay no ITP, individual ones always do', () => {
    assert.equal(getItp(550, 'professional', settings()), 0)
    assert.equal(getItp(550, 'private', settings({ privateShare: 0 })), 30.25)
    const ledger = buildLedger(reference)
    ledger.sales = ledger.sales.map(row => ({ ...row, seller: 'professional' }))
    const period = simulatePeriod(ledger, getMonthRange('2026-10'), settings(), TODAY)
    assert.deepEqual([period.itp, period.netProfit, period.knownSellers], [0, 2352, 35])
    assert.equal(simulateForecast({ ...DEFAULT_SCENARIO, itpShare: 0 }, settings()).netProfit, 2352)
  })

  test('unknown sellers are never exempt by default and follow the supposed percentage', () => {
    assert.equal(DEFAULT_SETTINGS.privateShare, 100)
    assert.equal(simulate(reference, getMonthRange('2026-10')).knownSellers, 0)
    assert.equal(getItp(550, 'unknown', settings()), 30.25)
    assert.equal(getItp(550, 'unknown', settings({ privateShare: 60 })), 18.15)
    assert.equal(getItp(550, 'unknown', settings({ privateShare: 0 })), 0)
  })

  test('the taxable base can be other than the purchase price', () => {
    assert.equal(getItp(500, 'private', settings({ itpBase: 120 })), 33)
    assert.equal(simulateForecast(DEFAULT_SCENARIO, settings({ itpBase: 200 })).itp, 2117.5)
  })
})

describe('periods', () => {
  test('losses: no IRPF reserve, and the simulated loss is larger than the recorded one', () => {
    const period = simulate({ history: [historical('h', 650, 250, '2026-10-12')] }, getMonthRange('2026-10'))
    assert.deepEqual([period.recordedProfit, period.itp, period.profitBeforeIrpf, period.irpf, period.netProfit], [-400, 35.75, -595.75, 0, -595.75])
  })

  test('without sales the fees are still paid, and the average margin is unknown, not zero', () => {
    const period = simulate({ history: [historical('h', 100, 150, '2026-10-12')], expenses: [expense(40, '2026-11-02')] }, getMonthRange('2026-11'))
    assert.deepEqual([period.units, period.averageMargin, period.itp, period.netProfit], [0, null, 0, -200])
  })

  test('without any record there is nothing to simulate', () => {
    const period = simulate({}, getYearRange(2026))
    assert.deepEqual([period.feeMonths, period.netProfit, period.goal], [0, 0, 0])
    assert.equal(getRecentScenario(buildLedger(rows()), TODAY), null)
  })

  test('fees: whole months, the current one included, and never before the activity or after today', () => {
    assert.equal(getFeeMonths(getYearRange(2026), '2026-07', TODAY), 6)
    assert.equal(getFeeMonths(getQuarterRange(2026, 3), '2026-08', TODAY), 2)
    assert.equal(getFeeMonths(getMonthRange('2026-12'), '2026-07', TODAY), 1)
    assert.equal(getFeeMonths(getMonthRange('2027-01'), '2026-07', TODAY), 0)
    assert.equal(getFeeMonths(getMonthRange('2026-06'), '2026-07', TODAY), 0)
    assert.equal(getFeeMonths({ from: '2026-11-16', to: '2026-12-31' }, '2026-07', TODAY), 1.5)
    assert.equal(getFeeMonths({ from: '2026-12-02', to: '2026-12-01' }, '2026-07', TODAY), 0)
  })

  test('limits of the periods', () => {
    assert.deepEqual([getMonthRange('2028-02').to, getQuarterRange(2026, 4), addMonths('2026-01', -1), addMonths('2026-12', 1)],
      ['2028-02-29', { from: '2026-10-01', to: '2026-12-31' }, '2025-12', '2027-01'])
    const data = { history: [historical('a', 1, 2, '2026-10-01'), historical('b', 1, 2, '2026-10-31'), historical('c', 1, 2, '2026-11-01')] }
    assert.equal(simulate(data, getMonthRange('2026-10')).units, 2)
  })
})

describe('devices waiting to be sold', () => {
  const data = rows({
    devices: [device('sold', 400, '2026-10-30', 'sold'), device('stock', 600, '2026-10-31')],
    sales: [sale('sold', 500, '2026-11-03')]
  })
  const ledger = buildLedger(data)

  test('their ITP is in the month of purchase and is not a cost until they are sold', () => {
    assert.equal(getPurchases(ledger, getMonthRange('2026-10'), settings()).itp, 55)
    assert.equal(simulatePeriod(ledger, getMonthRange('2026-10'), settings(), TODAY).itp, 0)
    assert.equal(simulatePeriod(ledger, getMonthRange('2026-11'), settings(), TODAY).itp, 22)
    assert.equal(getStock(ledger, settings()).itp, 33)
  })

  test('no ITP is counted twice or lost: purchased = sold + stock', () => {
    for (const source of [data, mixed, reference]) {
      const own = buildLedger(source), all = getYearRange(2026)
      assert.equal(getPurchases(own, all, settings()).itp, sumAmounts([simulatePeriod(own, all, settings(), TODAY).itp, getStock(own, settings()).itp]))
    }
  })

  test('calendar: the total adds the ITP of the purchases once, never the one of the sales', () => {
    const { months, totals } = getTaxCalendar(ledger, 2026, settings(), DEFAULT_SCENARIO, TODAY)
    const october = months[9], november = months[10]
    assert.deepEqual([october.purchasesItp, october.soldItp, october.total], [55, 0, 215])
    assert.deepEqual([november.purchasesItp, november.soldItp, november.total], [0, 22, 160])
    assert.equal(totals.total, sumAmounts([totals.selfEmployedFee, totals.advisoryFee, totals.purchasesItp, totals.irpf]))
  })
})

describe('calendar', () => {
  test('recorded, current and forecast months, and nothing before the activity', () => {
    const { months, quarters } = getTaxCalendar(buildLedger(reference), 2026, settings(), DEFAULT_SCENARIO, '2026-11-15')
    assert.deepEqual(months.map(month => month.state), [...Array(9).fill('inactive'), 'recorded', 'current', 'forecast'])
    assert.equal(months[8].total, 0)
    // October 1.881,25, November only fees (-160) and December like the forecast (1.881,25)
    assert.deepEqual([quarters[3].state, quarters[3].profitBeforeIrpf, quarters[3].reserve], ['forecast', 3602.5, 720.5])
    assert.deepEqual([months[9].irpf, months[10].irpf, months[11].irpf], [0, 0, 720.5])
  })

  test('a future year is all forecast and matches it', () => {
    const { months, totals } = getTaxCalendar(buildLedger(reference), 2027, settings(), DEFAULT_SCENARIO, TODAY)
    assert.ok(months.every(month => month.state === 'forecast'))
    assert.deepEqual(totals, { selfEmployedFee: 1200, advisoryFee: 720, purchasesItp: 12705, soldItp: 12705, irpf: 4515, total: 19140 })
  })

  test('IRPF accumulates in the year: a losing quarter reserves nothing and lowers the next one', () => {
    const data = { history: [historical('a', 1000, 500, '2026-08-10'), historical('b', 1000, 3000, '2026-10-10')] }
    const { quarters } = getTaxCalendar(buildLedger(rows(data)), 2026, settings({ selfEmployedFee: 0, advisoryFee: 0, itpRate: 0 }), DEFAULT_SCENARIO, '2026-12-31')
    assert.deepEqual(quarters.map(quarter => quarter.reserve), [0, 0, 0, 300])
  })

  test('historical purchases without date are reported, not placed in a month', () => {
    const calendar = getTaxCalendar(buildLedger(rows({ history: [historical('a', 100, 200, '2026-10-10', null)] })), 2026, settings(), DEFAULT_SCENARIO, TODAY)
    assert.deepEqual([calendar.undatedPurchases, calendar.totals.purchasesItp, calendar.months[9].soldItp], [1, 0, 5.5])
  })
})

describe('forecast', () => {
  test('when each device loses money after ITP, no quantity reaches the goal', () => {
    const forecast = simulateForecast({ ...DEFAULT_SCENARIO, salePrice: 575 }, settings())
    assert.deepEqual([forecast.unitsForGoal, forecast.breakEvenUnits], [null, null])
    assert.deepEqual([forecast.irpf, forecast.netProfit < 0], [0, true])
  })

  test('without sales only the fixed costs are left', () => {
    const forecast = simulateForecast({ ...DEFAULT_SCENARIO, units: 0 }, settings())
    assert.deepEqual([forecast.revenue, forecast.itp, forecast.netProfit, forecast.unitsForGoal], [0, 0, -560, 35])
  })

  test('the units for the goal are always the fewest', () => {
    for (const [purchasePrice, salePrice, expenses, irpfRate, monthlyGoal] of [[550, 650, 400, 20, 1500], [333.33, 377.77, 12.5, 0, 999.99], [90, 99, 0, 45, 2000], [500, 900, 0, 60, 1]]) {
      const own = settings({ irpfRate, monthlyGoal })
      const forecast = simulateForecast({ units: 1, purchasePrice, salePrice, expenses, itpShare: 100 }, own)
      assert.ok(forecast.simulate(forecast.unitsForGoal).netProfit >= monthlyGoal)
      assert.ok(forecast.simulate(forecast.unitsForGoal - 1).netProfit < monthlyGoal)
    }
  })

  test('recent real averages use only whole months', () => {
    assert.deepEqual(getRecentScenario(buildLedger(reference), '2026-11-20'),
      { months: ['2026-10'], scenario: { units: 35, purchasePrice: 550, salePrice: 650, expenses: 400 } })
    assert.deepEqual(getRecentScenario(buildLedger(reference), '2026-12-20').scenario, { units: 18, purchasePrice: 550, salePrice: 650, expenses: 200 })
  })
})

describe('calculator', () => {
  const calculate = (input, changes) => calculateDevice({ purchasePrice: 500, salePrice: 650, seller: 'private', taxBase: null, ...input }, settings(changes))

  test('maximum purchase price = (sale price - margin) / (1 + ITP)', () => {
    const device = calculate()
    assert.deepEqual([device.grossMargin, device.itp, device.marginAfterItp, device.irpf, device.netProfit], [150, 27.5, 122.5, 24.5, 98])
    assert.equal(device.maxPurchasePrice, 521.33) // 550 / 1.055 = 521,327
    assert.equal(device.minSalePrice, 627.5)
    assert.equal(device.reachesTarget, true)
  })

  test('buying or selling at the limit gives the target margin, and one cent more does not', () => {
    for (let salePrice = 150; salePrice < 1500; salePrice += 37.13) {
      const price = Math.round(salePrice * 100) / 100
      const { maxPurchasePrice } = calculate({ salePrice: price })
      assert.ok(calculate({ salePrice: price, purchasePrice: maxPurchasePrice }).reachesTarget, `${price}`)
      assert.ok(!calculate({ salePrice: price, purchasePrice: Math.round(maxPurchasePrice * 100 + 1) / 100 }).reachesTarget, `${price}`)
    }
    assert.equal(calculate({ salePrice: calculate().minSalePrice }).marginAfterItp, 100)
  })

  test('professional, unknown and other taxable base', () => {
    assert.deepEqual([calculate({ seller: 'professional' }).itp, calculate({ seller: 'professional' }).maxPurchasePrice], [0, 550])
    assert.equal(calculate({ seller: 'unknown' }).itp, 27.5)
    assert.equal(calculate({ seller: 'unknown' }, { privateShare: 50 }).itp, 13.75)
    const market = calculate({ taxBase: 600 })
    assert.deepEqual([market.base, market.itp, market.maxPurchasePrice, market.minSalePrice], [600, 33, 517, 633])
  })

  test('a loss reserves no IRPF, and an impossible target has no maximum price', () => {
    const device = calculate({ salePrice: 90 })
    assert.deepEqual([device.irpf, device.netProfit, device.maxPurchasePrice, device.reachesTarget], [0, -437.5, null, false])
  })
})

describe('warranty reserve', () => {
  const incidents = { simulateIncidents: true }

  test('reference case: the reserve is apart and does not lower the net profit', () => {
    for (const result of [simulateForecast(DEFAULT_SCENARIO, settings()), simulate(reference, getMonthRange('2026-10'))]) {
      assert.deepEqual([result.netProfit, result.warrantyReserve, result.reserveLeft, result.available, result.incidents], [1505, 525, 525, 980, 0])
    }
    assert.equal(simulateForecast(DEFAULT_SCENARIO, settings()).annualAvailable, 11760)
    const none = simulateForecast(DEFAULT_SCENARIO, settings({ warrantyReserve: 0 }))
    assert.deepEqual([none.netProfit, none.available], [1505, 1505])
  })

  test('breakdowns and returns are optional, and off by default', () => {
    assert.equal(DEFAULT_SETTINGS.simulateIncidents, false)
    assert.equal(simulateForecast(DEFAULT_SCENARIO, settings({ repairRate: 100, returnRate: 100 })).netProfit, 1505)
  })

  test('costs that the reserve covers do not lower the money available again', () => {
    // 35 x 5 % x 60 = 105 and 22.750 x 2 % x 15 % = 68,25
    for (const result of [simulateForecast(DEFAULT_SCENARIO, settings(incidents)), simulate(reference, getMonthRange('2026-10'), incidents)]) {
      assert.deepEqual([result.repairs, result.depreciation, result.coveredByReserve, result.beyondReserve], [105, 68.25, 173.25, 0])
      assert.deepEqual([result.irpf, result.netProfit, result.reserveLeft, result.available], [376.25, 1331.75, 351.75, 980])
    }
  })

  test('only what the reserve does not cover lowers the money available', () => {
    const result = simulateForecast(DEFAULT_SCENARIO, settings({ ...incidents, repairRate: 40 }))
    assert.deepEqual([result.incidents, result.coveredByReserve, result.beyondReserve, result.reserveLeft], [908.25, 525, 383.25, 0])
    assert.deepEqual([result.netProfit, result.available], [596.75, 596.75])
  })

  test('no euro is subtracted twice, with any combination', () => {
    for (const profit of [-300, 0, 1505.55]) for (const warrantyReserve of [0, 7.33, 15, 80]) for (const repairRate of [0, 5, 33.3]) for (const returnRate of [0, 2, 21.7]) {
      const result = applyWarranty(profit, 7, 4321.09, settings({ ...incidents, warrantyReserve, repairRate, returnRate }))
      assert.equal(result.available, sumAmounts([profit, -Math.max(result.warrantyReserve, result.incidents)]))
      assert.equal(result.netProfit, sumAmounts([profit, -result.incidents]))
      assert.equal(sumAmounts([result.coveredByReserve, result.reserveLeft]), result.warrantyReserve)
      assert.equal(sumAmounts([result.coveredByReserve, result.beyondReserve]), result.incidents)
    }
  })

  test('without sales there is nothing to reserve', () => {
    const period = simulate({ expenses: [expense(40, '2026-11-02')] }, getMonthRange('2026-11'), incidents)
    assert.deepEqual([period.warrantyReserve, period.incidents, period.netProfit, period.available], [0, 0, -200, -200])
  })

  test('the recorded figures, the taxes and the calendar do not depend on it', () => {
    const changes = { ...incidents, warrantyReserve: 90, repairRate: 50, returnRate: 50 }
    const plain = simulate(mixed, getYearRange(2026)), other = simulate(mixed, getYearRange(2026), changes)
    for (const key of ['units', 'revenue', 'cost', 'expenses', 'recordedProfit', 'itp', 'irpf', 'profitBeforeIrpf']) assert.equal(other[key], plain[key], key)
    const calendar = values => getTaxCalendar(buildLedger(mixed), 2026, settings(values), DEFAULT_SCENARIO, TODAY)
    assert.deepEqual(calendar(changes), calendar())
  })

  test('units for the goal and break-even are the fewest, breakdowns and returns included', () => {
    for (const changes of [{}, { repairRate: 30 }, { returnRate: 20, irpfRate: 45 }, { monthlyGoal: 1 }]) {
      const own = settings({ ...incidents, ...changes })
      const forecast = simulateForecast(DEFAULT_SCENARIO, own)
      for (const [units, goal] of [[forecast.unitsForGoal, own.monthlyGoal], [forecast.breakEvenUnits, 0]]) {
        assert.ok(forecast.simulate(units).netProfit >= goal && forecast.simulate(units - 1).netProfit < goal)
      }
    }
    // Each device leaves 55,80 EUR after IRPF: less than what breakdowns and returns would cost
    const losing = simulateForecast(DEFAULT_SCENARIO, settings({ ...incidents, repairRate: 100 }))
    assert.deepEqual([losing.unitsForGoal, losing.breakEvenUnits], [null, null])
  })
})

describe('two independent goals', () => {
  test('both start at 1.500 EUR: 35 devices for the net profit and 48 for the money available', () => {
    assert.deepEqual([DEFAULT_SETTINGS.monthlyGoal, DEFAULT_SETTINGS.availableGoal], [1500, 1500])
    const forecast = simulateForecast(DEFAULT_SCENARIO, settings())
    assert.deepEqual([forecast.unitsForGoal, forecast.unitsForAvailableGoal], [35, 48])
    // (48 x 69,75 - 560) x 0,8 - 48 x 15 = 1.510,40; with 47, 1.469,60
    assert.deepEqual([forecast.simulate(48).available, forecast.simulate(47).available], [1510.4, 1469.6])
  })

  test('changing one does not move the other', () => {
    const base = simulateForecast(DEFAULT_SCENARIO, settings())
    const net = simulateForecast(DEFAULT_SCENARIO, settings({ monthlyGoal: 3000 })), available = simulateForecast(DEFAULT_SCENARIO, settings({ availableGoal: 500 }))
    assert.ok(net.unitsForGoal > base.unitsForGoal && net.unitsForAvailableGoal === base.unitsForAvailableGoal)
    assert.ok(available.unitsForAvailableGoal < base.unitsForAvailableGoal && available.unitsForGoal === base.unitsForGoal)
    const period = simulate(reference, { from: '2026-10-01', to: '2026-11-30' }, { availableGoal: 700 })
    assert.deepEqual([period.goal, period.availableGoal], [3000, 1400])
  })

  test('the units for the money available are always the fewest', () => {
    for (const changes of [{}, { warrantyReserve: 0 }, { warrantyReserve: 33.33, availableGoal: 987.65 }, { simulateIncidents: true, repairRate: 30 }, { simulateIncidents: true, warrantyReserve: 2 }, { availableGoal: 0 }, { irpfRate: 0 }]) {
      const own = settings(changes), forecast = simulateForecast(DEFAULT_SCENARIO, own), units = forecast.unitsForAvailableGoal
      assert.ok(forecast.simulate(units).available >= own.availableGoal && forecast.simulate(units - 1).available < own.availableGoal, JSON.stringify(changes))
      assert.ok(units >= forecast.unitsForGoal || own.availableGoal < own.monthlyGoal)
    }
  })

  test('a reserve larger than what each device leaves only makes its own goal impossible', () => {
    const forecast = simulateForecast(DEFAULT_SCENARIO, settings({ warrantyReserve: 60 }))
    assert.deepEqual([forecast.unitsForGoal, forecast.unitsForAvailableGoal], [35, null])
  })
})

describe('individual or professional seller', () => {
  test('same prices: only the individual pays ITP', () => {
    const { individual, professional, equivalentPrice } = compareSellers({ purchasePrice: 500, salePrice: 650, taxBase: null }, settings())
    assert.deepEqual([individual.itp, individual.netProfit, individual.available, individual.maxPurchasePrice, individual.minSalePrice], [27.5, 98, 83, 521.33, 627.5])
    assert.deepEqual([professional.itp, professional.netProfit, professional.available, professional.maxPurchasePrice, professional.minSalePrice], [0, 120, 105, 550, 600])
    assert.equal(equivalentPrice, 527.5)
  })

  test('at the equivalent price both leave the same, also with another taxable base', () => {
    for (const taxBase of [null, 450, 725.5]) {
      const input = { purchasePrice: 500, salePrice: 650, taxBase }
      const { individual, equivalentPrice } = compareSellers(input, settings())
      assert.equal(compareSellers({ ...input, purchasePrice: equivalentPrice }, settings()).professional.netProfit, individual.netProfit)
    }
  })

  test('another taxable base changes the ITP, never the margin, and nothing for a professional', () => {
    const { individual, professional } = compareSellers({ purchasePrice: 500, salePrice: 650, taxBase: 600 }, settings({ itpBase: 150 }))
    assert.deepEqual([individual.base, individual.itp, individual.grossMargin, individual.marginAfterItp], [600, 33, 150, 117])
    assert.deepEqual([professional.itp, professional.marginAfterItp], [0, 150])
  })
})

test('saved settings: invalid values go back to the default one', () => {
  assert.deepEqual(restoreSettings({ itpRate: 7, irpfRate: 500, advisoryFee: '60', monthlyGoal: NaN, other: 1 }), settings({ itpRate: 7 }))
  assert.deepEqual(restoreSettings(null), DEFAULT_SETTINGS)
  assert.deepEqual(restoreScenario({ units: 12.4 }), { ...DEFAULT_SCENARIO, units: 12 })
  // Saved before the warranty existed: its values are the default ones
  assert.deepEqual(restoreSettings({ itpRate: 7, privateShare: 80 }), settings({ itpRate: 7, privateShare: 80 }))
  assert.equal(restoreSettings({ simulateIncidents: true }).simulateIncidents, true)
  assert.equal(restoreSettings({ simulateIncidents: 'yes' }).simulateIncidents, false)
})
