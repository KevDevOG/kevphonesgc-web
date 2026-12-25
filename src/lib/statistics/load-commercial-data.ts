import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows, IncompleteReadError } from '@/lib/supabase/fetch-all-rows'
import { logReadError } from '@/lib/finance/load-finance-data'
import { getSaleRequestDeviceId } from '@/lib/sale-requests/device-id'
import type { CatalogModel, CommercialRows, FirstRecords, QuoteRow, RequestRow, WantedRow } from './commercial'
import type { CommercialPeriod } from './commercial-period'

type Source = 'iphone_quotes' | 'sale_requests' | 'wanted_devices'

/** Only the columns that are counted. Names, phones, locations and notes are never requested. */
const COLUMNS: Record<Source, string> = {
  iphone_quotes: 'id, model_id, storage, quote_mode, created_at',
  sale_requests: 'id, status, quote_id, created_at',
  wanted_devices: 'id, model, storage, created_at'
}

/** Rows since the previous period, with the first one ever stored. The fixed end keeps the pages stable. */
async function loadSource<Row extends { id: string; created_at: string }>(supabase: SupabaseClient, source: Source, period: CommercialPeriod) {
  const from = period.previous?.from ?? period.from
  const [rows, first] = await Promise.all([
    fetchAllRows<Row>(source, () => {
      const query = supabase.from(source).select<string, Row>(COLUMNS[source], { count: 'exact' }).lt('created_at', new Date(period.to).toISOString())
      return from === null ? query : query.gte('created_at', new Date(from).toISOString())
    }),
    supabase.from(source).select('created_at').order('created_at', { ascending: true }).limit(1)
  ])
  if (first.error || !first.data) throw new IncompleteReadError(source, 'first record not available', first.error)
  return { rows, first: first.data.length ? Date.parse(first.data[0].created_at) : null }
}

/**
 * Requests of the period marked as purchased whose device cannot be identified. The link is saved
 * since WEB-005, by the id of the device or by its trade-in operation.
 */
async function countUnidentifiedPurchases(supabase: SupabaseClient, requests: RequestRow[]): Promise<number> {
  const ids = requests.filter(request => request.status === 'purchased').map(request => request.id)
  if (!ids.length) return 0
  const [devices, tradeIns] = await Promise.all([
    fetchAllRows<{ id: string }>('devices', () => supabase.from('devices').select<string, { id: string }>('id', { count: 'exact' })),
    fetchAllRows<{ id: string; sale_request_id: string | null }>('trade_in_operations', () =>
      supabase.from('trade_in_operations').select<string, { id: string; sale_request_id: string | null }>('id, sale_request_id', { count: 'exact' }))
  ])
  const known = new Set([...devices.map(device => device.id), ...tradeIns.map(operation => operation.sale_request_id)])
  return ids.filter(id => !known.has(id) && !known.has(getSaleRequestDeviceId(id))).length
}

export type CommercialData = {
  rows: CommercialRows
  firsts: FirstRecords
  models: CatalogModel[] | null
  /** Null when it could not be checked. */
  unidentifiedPurchases: number | null
}

/** Each source is independent: the ones that fail are null and never look like "no activity". */
export async function loadCommercialData(supabase: SupabaseClient, period: CommercialPeriod): Promise<CommercialData> {
  const orNull = <T>(read: Promise<T>) => read.catch(error => {
    logReadError('estadisticas', error)
    return null
  })
  const [quotes, requests, wanted, models] = await Promise.all([
    orNull(loadSource<QuoteRow>(supabase, 'iphone_quotes', period)),
    orNull(loadSource<RequestRow>(supabase, 'sale_requests', period)),
    orNull(loadSource<WantedRow>(supabase, 'wanted_devices', period)),
    orNull(fetchAllRows<CatalogModel>('device_models', () =>
      supabase.from('device_models').select<string, CatalogModel>('id, brand, name', { count: 'exact' })))
  ])
  const current = requests?.rows.filter(request => period.from === null || Date.parse(request.created_at) >= period.from)
  return {
    rows: { quotes: quotes?.rows ?? null, requests: requests?.rows ?? null, wanted: wanted?.rows ?? null },
    firsts: { quotes: quotes?.first ?? null, requests: requests?.first ?? null, wanted: wanted?.first ?? null },
    models,
    unidentifiedPurchases: current ? await orNull(countUnidentifiedPurchases(supabase, current)) : null
  }
}
