// Tests for the paged catalog reads: nothing missing, nothing repeated, and never a partial list.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { fetchAllRows, IncompleteReadError } from '../src/lib/supabase/fetch-all-rows.ts'

/**
 * Minimal stand-in for a PostgREST table: applies `order` and `range`, returns at most `maxRows`
 * rows per response and reports the exact count. Rows without a defined order come back shuffled
 * differently on every request, as a database is allowed to do.
 */
function fakeTable(rows, { maxRows = 1000, onRequest } = {}) {
  const requests = []
  const query = () => {
    const order = []
    let range = [0, Infinity]
    const builder = {
      order(column) { order.push(column); return builder },
      range(from, to) { range = [from, to]; return builder },
      then(resolve, reject) {
        const number = requests.push({ order, range })
        const source = (number % 2 ? [...rows] : [...rows].reverse()).sort((a, b) => {
          for (const column of order) {
            if (a[column] !== b[column]) return a[column] < b[column] ? -1 : 1
          }
          return 0
        })
        const [from, to] = range
        const result = {
          data: source.slice(from, Math.min(to + 1, from + maxRows)),
          error: null,
          count: rows.length,
        }
        return Promise.resolve(onRequest ? onRequest(number, result, rows) : result).then(resolve, reject)
      },
    }
    return builder
  }
  return { query, requests }
}

// 40 rows share each sort value.
const makeRows = total => Array.from({ length: total }, (_, i) => ({
  id: String((i * 7919) % total).padStart(6, '0') + '-' + i,
  sort_order: Math.floor(i / 40),
}))

const expectedIds = rows => [...rows]
  .sort((a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1))
  .map(row => row.id)

describe('fetchAllRows', () => {
  for (const [total, maxRows, pages] of [
    [0, 1000, 1], [1, 1000, 1], [970, 1000, 1], [999, 1000, 1], [1000, 1000, 1], [1001, 1000, 2],
    [2000, 1000, 2], [2400, 1000, 3],
    // Server limit below the requested page: a short page is not the end.
    [970, 500, 2], [1500, 100, 15], [2400, 7000, 3], [250, 37, 7],
  ]) {
    test(`${total} rows with a server limit of ${maxRows}: ${pages} request(s), complete and in order`, async () => {
      const rows = makeRows(total)
      const table = fakeTable(rows, { maxRows })
      const result = await fetchAllRows('t', table.query, ['sort_order'])
      assert.deepEqual(result.map(row => row.id), expectedIds(rows))
      assert.equal(new Set(result.map(row => row.id)).size, total)
      assert.equal(table.requests.length, pages)
      for (const request of table.requests) assert.deepEqual(request.order, ['sort_order', 'id'])
    })
  }

  const rejects = (table, reason) => assert.rejects(
    fetchAllRows('device_model_variants', table.query, ['sort_order']),
    error => error instanceof IncompleteReadError && error.source === 'device_model_variants' && reason.test(error.message)
  )

  for (const page of [1, 2, 3]) {
    test(`an error on page ${page} of 3 rejects instead of returning the rows already read`, () =>
      rejects(fakeTable(makeRows(2400), {
        onRequest: (n, result) => n === page ? { data: null, error: { code: '57014' }, count: null } : result,
      }), /query failed/))
  }

  test('keeps the original error as the cause', async () => {
    const failure = { code: '57014', message: 'statement timeout' }
    const table = fakeTable(makeRows(5), { onRequest: () => ({ data: null, error: failure, count: null }) })
    await assert.rejects(fetchAllRows('t', table.query), error => error.cause === failure)
  })

  test('rejects without an exact count: the end would be a guess', () =>
    rejects(fakeTable(makeRows(5), { onRequest: (n, result) => ({ ...result, count: null }) }), /missing exact count/))

  test('rejects an empty page before the end', () =>
    rejects(fakeTable(makeRows(1500), { onRequest: (n, result) => n === 2 ? { ...result, data: [] } : result }), /empty page/))

  test('rejects when rows are added or removed between pages', async () => {
    await rejects(fakeTable(makeRows(1500), {
      onRequest: (n, result, rows) => { if (n === 1) rows.push({ id: 'new', sort_order: 0 }); return result },
    }), /changed while reading/)
    await rejects(fakeTable(makeRows(1500), {
      onRequest: (n, result, rows) => { if (n === 1) rows.shift(); return result },
    }), /changed while reading/)
  })

  test('rejects a repeated row', () =>
    rejects(fakeTable(makeRows(1500), {
      onRequest: (n, result, rows) => n === 2 ? { ...result, data: [rows[0], ...result.data.slice(1)] } : result,
    }), /repeated row|changed/))

  test('stops when the server never lets it finish', () =>
    rejects(fakeTable(makeRows(1000), { maxRows: 1 }), /too many pages/))
})
