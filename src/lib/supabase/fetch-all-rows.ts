/** Rows requested per page. The server may return fewer (PostgREST `max-rows`), so it is never trusted. */
const PAGE_SIZE = 1000
/** Guard against an endless loop. */
const MAX_PAGES = 200

type PageResult<Row> = { data: Row[] | null; error: unknown; count: number | null }

type PageableQuery<Row> = PromiseLike<PageResult<Row>> & {
  order(column: string, options?: { ascending?: boolean }): PageableQuery<Row>
  range(from: number, to: number): PageableQuery<Row>
}

/** A read that could not be completed. The caller must never treat it as an empty list. */
export class IncompleteReadError extends Error {
  readonly source: string

  constructor(source: string, reason: string, cause?: unknown) {
    super(`Incomplete read of ${source}: ${reason}`)
    this.name = 'IncompleteReadError'
    this.source = source
    this.cause = cause
  }
}

/**
 * Reads every row of a query, page by page, or throws `IncompleteReadError`.
 *
 * - `query` builds the query from scratch for each page, without `order` or `range`. It must select
 *   `id` and ask for `{ count: 'exact' }`.
 * - Rows are sorted by `orderBy` and then by `id`, so repeated sort values cannot move a row from
 *   one page to another.
 * - The end is decided by the exact count, never by a short page: the server limit may be lower
 *   than the page size.
 * - An error, a missing count, an empty page before the end, a repeated row or a count that changes
 *   between pages throws, instead of returning part of the rows.
 */
export async function fetchAllRows<Row extends { id: string }>(
  source: string,
  query: () => PageableQuery<Row>,
  orderBy: string[] = []
): Promise<Row[]> {
  const rows: Row[] = []
  const seen = new Set<string>()
  let expected: number | null = null

  for (let page = 0; page < MAX_PAGES; page++) {
    let request = query()
    for (const column of orderBy) request = request.order(column, { ascending: true })
    const { data, error, count } = await request
      .order('id', { ascending: true })
      .range(rows.length, rows.length + PAGE_SIZE - 1)

    if (error || !data) throw new IncompleteReadError(source, 'query failed', error)
    if (typeof count !== 'number') throw new IncompleteReadError(source, 'missing exact count')
    if (expected !== null && count !== expected) {
      throw new IncompleteReadError(source, 'rows changed while reading')
    }
    expected = count

    for (const row of data) {
      if (seen.has(row.id)) throw new IncompleteReadError(source, 'repeated row')
      seen.add(row.id)
      rows.push(row)
    }

    if (rows.length === expected) return rows
    if (rows.length > expected) throw new IncompleteReadError(source, 'more rows than counted')
    if (data.length === 0) throw new IncompleteReadError(source, 'empty page before the end')
  }

  throw new IncompleteReadError(source, 'too many pages')
}
