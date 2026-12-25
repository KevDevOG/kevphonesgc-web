import type { Bucket, CommercialPeriod, Range } from './commercial-period'

export type QuoteRow = { id: string; model_id: string; storage: string; quote_mode: string; created_at: string }
export type RequestRow = { id: string; status: string; quote_id: string | null; created_at: string }
export type WantedRow = { id: string; model: string; storage: string | null; created_at: string }

/** Rows since the start of the previous period, or null when they could not be read. */
export type CommercialRows = { quotes: QuoteRow[] | null; requests: RequestRow[] | null; wanted: WantedRow[] | null }
/** Instant of the first row ever stored in each source: before it there is no data, not a zero. */
export type FirstRecords = { quotes: number | null; requests: number | null; wanted: number | null }

export type ModelDemand = {
  key: string
  modelId: string
  storage: string | null
  quotes: number
  /** Percentage of all the quotes of the period. */
  share: number
  sell: number
  tradeIn: number
  /** Null when the sale requests could not be read. */
  linked: number | null
  purchased: number | null
  /** Null without a comparable period. */
  previous: number | null
}

export type EvolutionPoint = {
  key: string
  label: string
  quotes: number | null
  linked: number | null
  requests: number | null
  purchased: number | null
  wanted: number | null
}

export type CommercialSummary = {
  quotes: { total: number; previous: number | null; linked: number | null; previousLinked: number | null; purchased: number | null } | null
  requests: {
    total: number; previous: number | null; linked: number; direct: number
    new: number; inProgress: number; purchased: number; discarded: number
  } | null
  wanted: { total: number; previous: number | null } | null
}

export const RANKING_SIZE = 10

/** Percentage, or null without anything to divide by: 0 of 0 is not a 0 %. */
export const getRate = (part: number | null, total: number | null) =>
  part === null || !total ? null : part / total * 100

const within = <Row extends { created_at: string }>(rows: Row[], { from, to }: { from: number | null; to: number }) =>
  rows.filter(row => {
    const time = Date.parse(row.created_at)
    return (from === null || time >= from) && time < to
  })

/** The previous period only counts if the source was already storing data during all of it. */
const isCovered = (first: number | null, range: Range | null): range is Range =>
  range !== null && first !== null && first <= range.from

/**
 * Status of the sale request of each quote. The database allows one request per quote, and links
 * it when the request is sent, so a quote is converted at most once.
 */
const getRequestStatusByQuote = (requests: RequestRow[]) =>
  new Map(requests.flatMap(request => request.quote_id ? [[request.quote_id, request.status] as const] : []))

/**
 * Totals of the period. Each percentage uses a single group:
 * - Quotes: those made in the period. Their requests and purchases count whenever they happened.
 * - Requests: those received in the period, with or without a quote, in their current status.
 */
export function getCommercialSummary(rows: CommercialRows, firsts: FirstRecords, period: CommercialPeriod): CommercialSummary {
  const statusByQuote = rows.requests && getRequestStatusByQuote(rows.requests)
  const countLinked = (quotes: QuoteRow[]) => statusByQuote && quotes.filter(quote => statusByQuote.has(quote.id)).length
  const countPrevious = (source: { created_at: string }[], first: number | null) =>
    isCovered(first, period.previous) ? within(source, period.previous).length : null

  const quotes = rows.quotes && within(rows.quotes, period)
  const requests = rows.requests && within(rows.requests, period)
  const wanted = rows.wanted && within(rows.wanted, period)
  const countStatus = (status: string) => requests!.filter(request => request.status === status).length

  return {
    quotes: quotes && {
      total: quotes.length,
      previous: countPrevious(rows.quotes!, firsts.quotes),
      linked: countLinked(quotes),
      previousLinked: isCovered(firsts.quotes, period.previous) ? countLinked(within(rows.quotes!, period.previous)) : null,
      purchased: statusByQuote && quotes.filter(quote => statusByQuote.get(quote.id) === 'purchased').length
    },
    requests: requests && {
      total: requests.length,
      previous: countPrevious(rows.requests!, firsts.requests),
      linked: requests.filter(request => request.quote_id).length,
      direct: requests.filter(request => !request.quote_id).length,
      new: countStatus('new'), inProgress: countStatus('in_progress'),
      purchased: countStatus('purchased'), discarded: countStatus('discarded')
    },
    wanted: wanted && { total: wanted.length, previous: countPrevious(rows.wanted!, firsts.wanted) }
  }
}

/**
 * Quotes per model, or per model and storage, most quoted first. It counts every stored quote, as
 * get_quote_demand() does for the price review (WEB-010).
 */
export function getQuoteDemand(
  rows: CommercialRows, firsts: FirstRecords, period: CommercialPeriod, by: 'model' | 'configuration'
): ModelDemand[] | null {
  if (!rows.quotes) return null
  const keyOf = (quote: QuoteRow) => by === 'model' ? quote.model_id : `${quote.model_id}_${quote.storage}`
  const statusByQuote = rows.requests && getRequestStatusByQuote(rows.requests)
  const quotes = within(rows.quotes, period)

  let previous: Map<string, number> | null = null
  if (isCovered(firsts.quotes, period.previous)) {
    previous = new Map()
    for (const quote of within(rows.quotes, period.previous)) previous.set(keyOf(quote), (previous.get(keyOf(quote)) ?? 0) + 1)
  }

  const demand = new Map<string, ModelDemand>()
  for (const quote of quotes) {
    const key = keyOf(quote)
    const row = demand.get(key) ?? {
      key, modelId: quote.model_id, storage: by === 'model' ? null : quote.storage, quotes: 0, share: 0, sell: 0, tradeIn: 0,
      linked: statusByQuote && 0, purchased: statusByQuote && 0, previous: previous && (previous.get(key) ?? 0)
    }
    row.quotes++
    if (quote.quote_mode === 'trade_in') row.tradeIn++
    else row.sell++
    if (statusByQuote?.has(quote.id)) row.linked!++
    if (statusByQuote?.get(quote.id) === 'purchased') row.purchased!++
    demand.set(key, row)
  }
  return [...demand.values()]
    .map(row => ({ ...row, share: row.quotes / quotes.length * 100 }))
    .sort((a, b) => b.quotes - a.quotes || a.key.localeCompare(b.key))
}

/** Same groups as the summary, by the date of each quote, request or search. */
export function getEvolution(rows: CommercialRows, firsts: FirstRecords, buckets: Bucket[]): EvolutionPoint[] {
  const statusByQuote = rows.requests && getRequestStatusByQuote(rows.requests)
  // Before the first record of a source nothing was being stored: unknown, not zero
  const select = <Row extends { created_at: string }>(source: Row[] | null, first: number | null, bucket: Bucket) =>
    source && (first === null || bucket.to > first) ? within(source, bucket) : null

  return buckets.map(bucket => {
    const quotes = select(rows.quotes, firsts.quotes, bucket)
    const requests = select(rows.requests, firsts.requests, bucket)
    return {
      key: bucket.key, label: bucket.label,
      quotes: quotes?.length ?? null,
      linked: quotes && statusByQuote && quotes.filter(quote => statusByQuote.has(quote.id)).length,
      requests: requests?.length ?? null,
      purchased: requests && requests.filter(request => request.status === 'purchased').length,
      wanted: select(rows.wanted, firsts.wanted, bucket)?.length ?? null
    }
  })
}

export type CatalogModel = { id: string; brand: string; name: string }
export type WantedDemand = { key: string; label: string; storage: string | null; modelId: string | null; count: number }

const normalize = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9+]+/g, ' ').trim()

/**
 * What buyers ask for. They write the model by hand, so it is only matched with the catalogue when
 * it is exactly the name of one model. Anything else ("16") keeps the text of the customer.
 */
export function getWantedDemand(wanted: WantedRow[] | null, period: CommercialPeriod, models: CatalogModel[] | null): WantedDemand[] | null {
  if (!wanted) return null
  const byName = new Map<string, CatalogModel | null>()
  for (const model of models ?? []) {
    for (const name of new Set([normalize(model.name), normalize(`${model.brand} ${model.name}`)])) {
      // The same name in two models is ambiguous
      byName.set(name, byName.has(name) ? null : model)
    }
  }
  const demand = new Map<string, WantedDemand>()
  for (const row of within(wanted, period)) {
    const model = byName.get(normalize(row.model)) ?? null
    const storage = row.storage?.trim() || null
    const key = `${model?.id ?? normalize(row.model)}_${storage ? normalize(storage) : ''}`
    const entry = demand.get(key) ?? { key, label: model?.name ?? row.model.trim(), storage, modelId: model?.id ?? null, count: 0 }
    entry.count++
    demand.set(key, entry)
  }
  return [...demand.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'))
}

export type SoldModel = { id: string; units: number; averageMargin: number | null }
export type ModelComparison = {
  modelId: string
  /** Null when that source could not be read. */
  quotes: number | null
  sold: number | null
  wanted: number | null
  /** Average gross margin of the units sold with a known margin. */
  averageMargin: number | null
}

/** Models at the top of any of the three lists, with their figure in all of them. */
export function compareModels(
  demand: ModelDemand[] | null, sold: SoldModel[] | null, wanted: WantedDemand[] | null, top = 5
): ModelComparison[] {
  const count = (entries: [string, number][] | undefined) => {
    if (!entries) return null
    const totals = new Map<string, number>()
    for (const [id, amount] of entries) totals.set(id, (totals.get(id) ?? 0) + amount)
    return totals
  }
  const quotes = count(demand?.map(row => [row.modelId, row.quotes]))
  const units = count(sold?.map(row => [row.id, row.units]))
  const searches = count(wanted?.flatMap(row => row.modelId ? [[row.modelId, row.count] as [string, number]] : []))
  const leaders = (totals: Map<string, number> | null) =>
    [...totals ?? []].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top).map(([id]) => id)

  return [...new Set([quotes, units, searches].flatMap(leaders))].map(modelId => ({
    modelId,
    quotes: quotes && (quotes.get(modelId) ?? 0),
    sold: units && (units.get(modelId) ?? 0),
    wanted: searches && (searches.get(modelId) ?? 0),
    averageMargin: sold?.find(row => row.id === modelId)?.averageMargin ?? null
  })).sort((a, b) => (b.sold ?? 0) - (a.sold ?? 0) || (b.quotes ?? 0) - (a.quotes ?? 0) || a.modelId.localeCompare(b.modelId))
}
