// Financial figures of Inicio and Finanzas, and the goals of 2027.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getCashBreakdown, getMonth, getMonthlyResults, getStockCapital, isSameAmount, sumAmounts } from '../src/lib/finance/results.ts'
import { getBarFill, getCapitalGoal, getExpectedProfit, getGoalPercentage, getProfitGoal, getProfitViews, MONTHLY_REFERENCE } from '../src/lib/finance/goals.ts'

const opening = { opening_cash: 1000, opening_date: '2026-09-10' }
const device = (id, purchase_price, status = 'available', extra = {}) => ({ id, purchase_price, status, purchased_at: '2026-10-01', ...extra })
const sale = (device_id, final_sale_price, sold_at) => ({ id: `s-${device_id}`, device_id, final_sale_price, sold_at })
const expense = (amount, expense_date) => ({ id: `e-${expense_date}-${amount}`, amount, expense_date })
const movement = (movement_type, amount, movement_date = '2026-10-05') => ({ id: movement_type, movement_type, amount, movement_date })
const rows = (data = {}) => ({ sales: [], devices: [], expenses: [], movements: [], history: [], ...data })
/** Results with only the profit of each month. */
const profits = months => new Map(Object.entries(months).map(([month, netProfit]) => [month, { units: 0, revenue: 0, grossProfit: netProfit, expenses: 0, netProfit }]))

test('cash: only movements since the opening day, included', () => {
  const cash = getCashBreakdown(opening, rows({
    devices: [device('a', 300, 'sold', { purchased_at: '2026-09-09' }), device('b', 200, 'available', { purchased_at: '2026-09-10' })],
    sales: [sale('a', 450, '2026-09-10')],
    expenses: [expense(70, '2026-09-09'), expense(30, '2026-09-10')],
    movements: [movement('contribution', 500), movement('withdrawal', 120), movement('adjustment', -5), movement('withdrawal', 999, '2026-09-09')]
  }))
  assert.deepEqual(cash, { openingCash: 1000, salesTotal: 450, purchasesTotal: 200, expensesTotal: 30, contributionsTotal: 500, withdrawalsTotal: 120, adjustmentsTotal: -5, expectedCash: 1595 })
})

test('decimals never leave a remainder', () => {
  assert.equal(sumAmounts([0.1, 0.2, -0.3]), 0)
  assert.equal(getCashBreakdown({ ...opening, opening_cash: 0 }, rows({ expenses: Array.from({ length: 10 }, () => expense(0.1, '2026-10-01')) })).expectedCash, -1)
})

test('stock capital: published, hidden and reserved devices at purchase price, never sold ones', () => {
  assert.equal(getStockCapital([
    device('published', 100, 'available', { is_published: true }), device('hidden', 200, 'available', { is_published: false }),
    device('reserved', 400, 'available', { reserved_at: '2026-10-01' }), device('sold', 800, 'sold')
  ]), 700)
})

test('profit: capital contributions, withdrawals and adjustments never count', () => {
  const data = rows({ devices: [device('a', 300, 'sold')], sales: [sale('a', 450, '2026-10-31')], expenses: [expense(50, '2026-10-01')] })
  const expected = { units: 1, revenue: 450, grossProfit: 150, expenses: 50, netProfit: 100 }
  assert.deepEqual(getMonth(getMonthlyResults(data), '2026-10'), expected)
  assert.deepEqual(getMonth(getMonthlyResults({ ...data, movements: [movement('contribution', 9000), movement('withdrawal', 5000), movement('adjustment', 700)] }), '2026-10'), expected)
})

test('historical sales count in the results and not in the cash', () => {
  const data = rows({ history: [{ id: 'h', sale_date: '2026-09-20', sale_price: 500, gross_profit: 80 }] })
  assert.equal(getMonth(getMonthlyResults(data), '2026-09').netProfit, 80)
  assert.equal(getCashBreakdown(opening, data).expectedCash, 1000)
})

test('trade-in: full sale price and full purchase price, and capital grows only by the profit', () => {
  const capital = data => getCashBreakdown(opening, data).expectedCash + getStockCapital(data.devices)
  const before = rows({ devices: [device('out', 500)] })
  const after = rows({ devices: [device('out', 500, 'sold'), device('in', 200)], sales: [sale('out', 650, '2026-10-10')] })
  assert.equal(getCashBreakdown(opening, after).expectedCash - getCashBreakdown(opening, before).expectedCash, 450)
  assert.equal(capital(after) - capital(before), 150)
  assert.equal(getMonth(getMonthlyResults(after), '2026-10').grossProfit, 150)
})

test('cancelled sale: the sale disappears, the device returns to stock and nothing is left', () => {
  const data = rows({ devices: [device('a', 300)] })
  assert.equal(getMonth(getMonthlyResults(data), '2026-10').netProfit, 0)
  assert.equal(getStockCapital(data.devices), 300)
})

test('a sale at a loss and a month with only expenses are negative', () => {
  const results = getMonthlyResults(rows({ devices: [device('a', 300, 'sold')], sales: [sale('a', 250, '2027-01-31')], expenses: [expense(40, '2027-02-01')] }))
  assert.deepEqual([getMonth(results, '2027-01').netProfit, getMonth(results, '2027-02').netProfit, getMonth(results, '2027-03').netProfit], [-50, -40, 0])
})

test('a sale without its device is an error, not a smaller profit', () => {
  assert.throws(() => getMonthlyResults(rows({ sales: [sale('missing', 450, '2026-10-31')] })))
})

test('before 2027 the goal is pending and 2026 does not count', () => {
  const goal = getProfitGoal(profits({ '2026-12': 9000, '2027-01': 500 }), '2026-12-31')
  assert.deepEqual([goal.status, goal.daysToStart, goal.accumulated, goal.expected, goal.remaining], ['pending', 1, 0, 0, 25000])
  assert.ok(goal.quarters.every(quarter => quarter.state === 'future' && quarter.accumulated === null))
  assert.equal(getProfitGoal(profits({}), '2026-12-25').daysToStart, 7)
})

test('first and last day of the year, and the year after', () => {
  const year = profits({ '2026-12': 9000, '2027-01': 300, '2027-12': 700, '2028-01': 5000 })
  const at = today => { const goal = getProfitGoal(year, today); return [goal.status, goal.accumulated, goal.expected] }
  assert.deepEqual(at('2027-01-01'), ['on_track', 300, 0])
  assert.deepEqual(at('2027-12-31'), ['behind', 1000, 24932.8])
  assert.deepEqual(at('2028-01-01'), ['missed', 1000, 25000])
})

test('the goal in proportion to the date matches every quarterly milestone', () => {
  assert.deepEqual(['2027-04-01', '2027-07-01', '2027-10-01', '2028-01-01'].map(getExpectedProfit), [6250, 12500, 18750, 25000])
  assert.equal(getExpectedProfit('2027-02-01'), 2083.33)
  assert.equal(getExpectedProfit('2027-02-15'), 3125)
  let previous = -1
  for (let day = Date.UTC(2027, 0, 1); day < Date.UTC(2028, 0, 1); day += 86_400_000) {
    const expected = getExpectedProfit(new Date(day).toISOString().slice(0, 10))
    assert.ok(expected > previous)
    previous = expected
  }
})

test('status: behind, on track, reached and exceeded', () => {
  const at = january => { const goal = getProfitGoal(profits({ '2027-01': january }), '2027-02-01'); return [goal.status, goal.percentage, goal.remaining, goal.difference] }
  assert.deepEqual(at(2083.32), ['behind', 8.3, 22916.68, -0.01])
  assert.deepEqual(at(2083.33), ['on_track', 8.3, 22916.67, 0])
  assert.deepEqual(at(0), ['behind', 0, 25000, -2083.33])
  assert.deepEqual(at(-800), ['behind', -3.2, 25800, -2883.33])
  assert.deepEqual(at(24999.99), ['on_track', 99.9, 0.01, 22916.66])
  assert.deepEqual(at(25000), ['reached', 100, 0, 22916.67])
  assert.deepEqual(at(31250), ['reached', 125, -6250, 29166.67])
})

test('quarters: change of quarter, partial and complete', () => {
  const results = profits({ '2027-01': 3000, '2027-02': -500, '2027-03': 4000, '2027-04': 1000 })
  const at = today => getProfitGoal(results, today).quarters.map(quarter => [quarter.state, quarter.profit, quarter.accumulated])
  assert.deepEqual(at('2027-03-31'), [['current', 6500, 6500], ['future', null, null], ['future', null, null], ['future', null, null]])
  assert.deepEqual(at('2027-04-01'), [['complete', 6500, 6500], ['current', 1000, 7500], ['future', null, null], ['future', null, null]])
  assert.deepEqual(at('2027-12-31').map(quarter => quarter[0]), ['complete', 'complete', 'complete', 'current'])
  assert.deepEqual(at('2028-01-01').map(quarter => quarter[2]), [6500, 7500, 7500, 7500])
  assert.deepEqual(getProfitGoal(results, '2027-05-01').quarters.map(quarter => quarter.milestone), [6250, 12500, 18750, 25000])
})

test('capital goal: negative cash, reached and exceeded', () => {
  assert.deepEqual(getCapitalGoal(4277, 1050), { total: 5327, cash: 4277, stock: 1050, percentage: 53.2, remaining: 4673 })
  assert.deepEqual(getCapitalGoal(-300, 200), { total: -100, cash: -300, stock: 200, percentage: -1, remaining: 10100 })
  assert.equal(getCapitalGoal(9000, 1000).remaining, 0)
  assert.deepEqual(getCapitalGoal(12000, 3000), { total: 15000, cash: 12000, stock: 3000, percentage: 150, remaining: -5000 })
  assert.deepEqual([-3, 0, 53.2, 150].map(getBarFill), [0, 0, 53.2, 100])
  assert.equal(getGoalPercentage(24999.99, 25000), 99.9)
})

test('chart: six months across the year, and the reference only in 2027', () => {
  const [recent, y2026, y2027, ...rest] = getProfitViews(profits({ '2026-07': 1700, '2026-12': 1615, '2027-01': 200 }), '2027-01-15')
  assert.equal(rest.length, 0)
  assert.deepEqual(recent.periods.map(period => [period.key, period.profit, period.state, period.reference !== null]), [
    ['2026-08', 0, 'complete', false], ['2026-09', 0, 'complete', false], ['2026-10', 0, 'complete', false],
    ['2026-11', 0, 'complete', false], ['2026-12', 1615, 'complete', false], ['2027-01', 200, 'current', true]
  ])
  assert.deepEqual([y2026.id, y2026.accumulated, y2026.periods[0].key, y2026.periods.length], ['2026', 3315, '2026-07', 6])
  assert.deepEqual([y2027.accumulated, y2027.periods.length, y2027.periods[1].state, y2027.periods[1].profit], [200, 12, 'future', null])
  assert.ok(y2027.periods.every(period => period.reference === MONTHLY_REFERENCE))
})

test('chart: before 2027 there is no 2027 view, and without records it still works', () => {
  assert.deepEqual(getProfitViews(profits({ '2026-07': 1700 }), '2026-12-31').map(view => view.id), ['recent', '2026'])
  assert.deepEqual(getProfitViews(new Map(), '2026-12-31').map(view => view.accumulated), [null, 0])
  assert.deepEqual(getProfitViews(new Map(), '2027-03-31')[0].periods.map(period => period.key), ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03'])
})

test('amounts are compared in whole cents', () => {
  assert.equal(isSameAmount(0.1 + 0.2, 0.3), true)
  assert.equal(isSameAmount(1.005 * 1000, 1005), true)
  assert.equal(isSameAmount(-0.001, 0), true)
  assert.equal(isSameAmount(4449, 4449.01), false)
  assert.equal(isSameAmount(4449, -4449), false)
  assert.equal(isSameAmount(Number.NaN, 0), false)
})
