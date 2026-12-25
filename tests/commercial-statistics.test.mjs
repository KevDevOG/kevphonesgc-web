import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { canaryMidnight, formatDays, getBuckets, getCommercialPeriod } from '../src/lib/statistics/commercial-period.ts'
import { compareModels, getCommercialSummary, getEvolution, getQuoteDemand, getRate, getWantedDemand } from '../src/lib/statistics/commercial.ts'
import { getSaleRequestDeviceId } from '../src/lib/sale-requests/device-id.ts'

const iso = time => new Date(time).toISOString()
const NOW = Date.parse('2026-12-25T21:00:00Z')
const period = (value, today = '2026-12-25', now = NOW) => getCommercialPeriod(value, today, now)
const OLD = { quotes: 0, requests: 0, wanted: 0 }

let next = 0
const quote = (created_at, o = {}) => ({ id: `q${++next}`, model_id: 'm16', storage: '128 GB', quote_mode: 'sell', created_at, ...o })
const request = (created_at, o = {}) => ({ id: `r${++next}`, status: 'new', quote_id: null, created_at, ...o })
const wanted = (created_at, model, storage = null) => ({ id: `w${++next}`, model, storage, created_at })
const rows = (quotes = [], requests = [], searches = []) => ({ quotes, requests, wanted: searches })

describe('periods in the Canary Islands', () => {
  test('midnight follows the summer time', () => {
    assert.equal(iso(canaryMidnight('2026-12-01')), '2026-12-01T00:00:00.000Z')
    assert.equal(iso(canaryMidnight('2026-07-01')), '2026-06-30T23:00:00.000Z')
    // The clock changes on 29 March and 25 October 2026, after midnight
    assert.equal(iso(canaryMidnight('2026-03-29')), '2026-03-29T00:00:00.000Z')
    assert.equal(iso(canaryMidnight('2026-03-30')), '2026-03-29T23:00:00.000Z')
    assert.equal(iso(canaryMidnight('2026-10-25')), '2026-10-24T23:00:00.000Z')
    assert.equal(iso(canaryMidnight('2026-10-26')), '2026-10-26T00:00:00.000Z')
  })

  test('the month in progress is compared with the same days of the previous one', () => {
    const { startDay, from, to, label, previous } = period('1')
    assert.equal(startDay, '2026-12-01')
    assert.deepEqual([iso(from), to, label], ['2026-12-01T00:00:00.000Z', NOW, '1–25 dic 2026'])
    assert.deepEqual([iso(previous.from), iso(previous.to), previous.label], ['2026-11-01T00:00:00.000Z', '2026-11-25T21:00:00.000Z', '1–25 nov 2026'])
  })

  test('several months, 30 days and the whole history', () => {
    const three = period('3')
    assert.deepEqual([iso(three.from), iso(three.previous.from), iso(three.previous.to)], ['2026-09-30T23:00:00.000Z', '2026-06-30T23:00:00.000Z', '2026-09-25T20:00:00.000Z'])
    const days = period('30')
    assert.deepEqual([days.startDay, iso(days.previous.from), iso(days.previous.to)], ['2026-11-26', '2026-10-27T00:00:00.000Z', '2026-11-25T21:00:00.000Z'])
    assert.equal(period('12').label, '1 ene – 25 dic 2026')
    assert.deepEqual([period('all').from, period('all').previous], [null, null])
  })

  test('a shorter previous month never overlaps with the current one', () => {
    const { from, previous } = period('1', '2027-03-31', Date.parse('2027-03-31T20:00:00Z'))
    assert.ok(previous.to <= from)
    assert.equal(previous.label, '1–28 feb 2027')
  })

  test('the groups of the evolution cover the period without gaps or overlaps', () => {
    for (const value of ['1', '30', '3', '6', '12']) {
      const { startDay, from, to } = period(value)
      const buckets = getBuckets(value, startDay, '2026-12-25', NOW)
      assert.equal(buckets[0].from, from, value)
      assert.equal(buckets.at(-1).to, to, value)
      buckets.slice(1).forEach((bucket, index) => assert.equal(bucket.from, buckets[index].to, value))
    }
    assert.deepEqual(getBuckets('1', '2026-12-01', '2026-12-25', NOW).map(bucket => bucket.label), ['1–7 dic', '8–14 dic', '15–21 dic', '22–25 dic'])
    assert.equal(getBuckets('30', '2026-11-26', '2026-12-25', NOW).length, 5)
    assert.equal(getBuckets('12', '2026-01-01', '2026-12-25', NOW).length, 12)
    assert.equal(formatDays('2026-11-26', '2026-12-01'), '26 nov – 1 dic')
  })
})

describe('conversion', () => {
  test('quotes and requests are counted in their own groups', () => {
    const before = quote('2026-11-30T23:50:00Z')
    const inside = quote('2026-12-10T10:00:00Z')
    const lost = quote('2026-12-11T10:00:00Z')
    const summary = getCommercialSummary(rows([before, inside, lost], [
      // Quoted in November and sent in December: November quote, December request
      request('2026-12-01T00:10:00Z', { quote_id: before.id, status: 'purchased' }),
      request('2026-12-10T10:20:00Z', { quote_id: inside.id }),
      request('2026-12-12T10:00:00Z', { status: 'discarded' }),
      request('2026-12-13T10:00:00Z', { status: 'in_progress' })
    ]), OLD, period('1'))
    assert.deepEqual(summary.quotes, { total: 2, previous: 0, linked: 1, previousLinked: 0, purchased: 0 })
    assert.deepEqual(summary.requests, { total: 4, previous: 0, linked: 2, direct: 2, new: 1, inProgress: 1, purchased: 1, discarded: 1 })
  })

  test('a status change moves the request and the purchase, never the total', () => {
    const one = quote('2026-12-10T10:00:00Z')
    const at = status => getCommercialSummary(rows([one], [request('2026-12-10T10:20:00Z', { quote_id: one.id, status })]), OLD, period('1'))
    for (const status of ['new', 'in_progress', 'purchased', 'discarded']) {
      const { quotes, requests } = at(status)
      assert.deepEqual([quotes.total, quotes.linked, requests.total], [1, 1, 1], status)
      assert.equal(quotes.purchased, status === 'purchased' ? 1 : 0, status)
      assert.equal(requests.new + requests.inProgress + requests.purchased + requests.discarded, 1, status)
    }
  })

  test('two requests for one quote would convert it only once', () => {
    const one = quote('2026-12-10T10:00:00Z')
    const { quotes } = getCommercialSummary(rows([one], [request('2026-12-10T10:20:00Z', { quote_id: one.id }), request('2026-12-10T10:30:00Z', { quote_id: one.id })]), OLD, period('1'))
    assert.equal(quotes.linked, 1)
  })

  test('an empty period is zero and has no percentage', () => {
    const summary = getCommercialSummary(rows(), { quotes: null, requests: null, wanted: null }, period('1'))
    assert.deepEqual(summary.quotes, { total: 0, previous: null, linked: 0, previousLinked: null, purchased: 0 })
    assert.equal(summary.wanted.total, 0)
    assert.equal(getRate(0, 0), null)
    assert.equal(getRate(null, 10), null)
    assert.equal(getRate(0, 10), 0)
  })

  test('a failed read is null, and only affects what depends on it', () => {
    const quotes = [quote('2026-12-10T10:00:00Z')]
    const withoutRequests = getCommercialSummary({ quotes, requests: null, wanted: null }, OLD, period('1'))
    assert.deepEqual([withoutRequests.quotes.total, withoutRequests.quotes.linked, withoutRequests.quotes.purchased], [1, null, null])
    assert.deepEqual([withoutRequests.requests, withoutRequests.wanted], [null, null])
    const demand = getQuoteDemand({ quotes, requests: null, wanted: null }, OLD, period('1'), 'model')
    assert.deepEqual([demand[0].quotes, demand[0].linked, demand[0].purchased], [1, null, null])
    assert.equal(getQuoteDemand({ quotes: null, requests: [], wanted: [] }, OLD, period('1'), 'model'), null)
  })

  test('there is no comparison with a time without records', () => {
    const quotes = [quote('2026-11-10T10:00:00Z'), quote('2026-12-10T10:00:00Z')]
    const compare = first => getCommercialSummary(rows(quotes), { ...OLD, quotes: Date.parse(first) }, period('1')).quotes.previous
    assert.equal(compare('2026-10-01T00:00:00Z'), 1)
    assert.equal(compare('2026-11-10T10:00:00Z'), null)
  })
})

describe('most quoted devices', () => {
  const quotes = [
    quote('2026-12-02T10:00:00Z'), quote('2026-12-03T10:00:00Z', { storage: '256 GB', quote_mode: 'trade_in' }), quote('2026-12-04T10:00:00Z'),
    quote('2026-12-05T10:00:00Z', { model_id: 'm15' }), quote('2026-11-05T10:00:00Z', { model_id: 'm15' }), quote('2026-11-06T10:00:00Z', { model_id: 'm14' }),
    // After the equivalent day: not comparable
    quote('2026-11-28T10:00:00Z', { model_id: 'm15' })
  ]
  const data = rows(quotes, [request('2026-12-02T10:10:00Z', { quote_id: quotes[0].id, status: 'purchased' }), request('2026-12-04T10:10:00Z', { quote_id: quotes[2].id })])

  test('by model', () => {
    const demand = getQuoteDemand(data, OLD, period('1'), 'model')
    assert.deepEqual(demand, [
      { key: 'm16', modelId: 'm16', storage: null, quotes: 3, share: 75, sell: 2, tradeIn: 1, linked: 2, purchased: 1, previous: 0 },
      { key: 'm15', modelId: 'm15', storage: null, quotes: 1, share: 25, sell: 1, tradeIn: 0, linked: 0, purchased: 0, previous: 1 }
    ])
  })

  test('by model and storage', () => {
    const demand = getQuoteDemand(data, OLD, period('1'), 'configuration')
    assert.deepEqual(demand.map(row => [row.key, row.quotes, row.share]), [['m16_128 GB', 2, 50], ['m15_128 GB', 1, 25], ['m16_256 GB', 1, 25]])
  })
})

test('evolution: months before the first record are unknown, not zero', () => {
  const quotes = [quote('2026-11-10T10:00:00Z'), quote('2026-11-11T10:00:00Z')]
  const buckets = getBuckets('3', '2026-10-01', '2026-12-25', NOW)
  const points = getEvolution(rows(quotes, [request('2026-11-10T10:10:00Z', { quote_id: quotes[0].id })]), { quotes: Date.parse(quotes[0].created_at), requests: 0, wanted: null }, buckets)
  assert.deepEqual(points.map(point => point.quotes), [null, 2, 0])
  assert.deepEqual(points.map(point => point.linked), [null, 1, 0])
  assert.deepEqual(points.map(point => point.requests), [0, 1, 0])
  assert.deepEqual(points.map(point => point.wanted), [0, 0, 0])
  assert.ok(getEvolution({ quotes: null, requests: null, wanted: null }, OLD, buckets).every(point => point.quotes === null && point.linked === null && point.requests === null))
})

describe('buyers and sales', () => {
  const models = [{ id: 'm16', brand: 'Apple', name: 'iPhone 16' }, { id: 'm15', brand: 'Apple', name: 'iPhone 15' }, { id: 'a', brand: 'Apple', name: 'Mini' }, { id: 'b', brand: 'Otra', name: 'Mini' }]
  const day = '2026-12-10T10:00:00Z'

  test('the text of a customer is matched only with the exact name of one model', () => {
    const demand = getWantedDemand([wanted(day, 'iphone  16', '128'), wanted(day, 'Apple iPhone 16', '128'), wanted(day, '16', '128'), wanted(day, 'iPhone 16 Pro'), wanted(day, 'mini'), wanted('2026-11-01T10:00:00Z', 'iPhone 16')], period('1'), models)
    assert.deepEqual(demand.map(row => [row.label, row.modelId, row.count]), [['iPhone 16', 'm16', 2], ['16', null, 1], ['iPhone 16 Pro', null, 1], ['mini', null, 1]])
    assert.equal(getWantedDemand(null, period('1'), models), null)
    assert.equal(getWantedDemand([wanted(day, 'iPhone 16')], period('1'), null)[0].modelId, null)
  })

  test('comparison: zero when there is none, null when it could not be read', () => {
    const demand = getQuoteDemand(rows([quote(day), quote(day, { model_id: 'm15' })]), OLD, period('1'), 'model')
    const sold = [{ id: 'm15', units: 2, averageMargin: 50 }, { id: 'a', units: 1, averageMargin: null }]
    assert.deepEqual(compareModels(demand, sold, getWantedDemand([wanted(day, 'iPhone 16'), wanted(day, 'iPhone 16', '128')], period('1'), models)), [
      { modelId: 'm15', quotes: 1, sold: 2, wanted: 0, averageMargin: 50 },
      { modelId: 'a', quotes: 0, sold: 1, wanted: 0, averageMargin: null },
      { modelId: 'm16', quotes: 1, sold: 0, wanted: 2, averageMargin: null }
    ])
    assert.deepEqual(compareModels(null, sold, null).map(row => [row.quotes, row.wanted]), [[null, null], [null, null]])
    assert.deepEqual(compareModels(null, null, null), [])
  })
})

test('device of a sale request: same id as the database function', () => {
  // Calculated in PostgreSQL with step 3 of migration 066
  assert.equal(getSaleRequestDeviceId('00000000-0000-4000-8000-000000000001'), '56b47bdf-465e-8818-90eb-a1c31862a606')
})
