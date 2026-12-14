import 'server-only'

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import {
  mapSoldInventoryRow,
  SOLD_RETENTION_DAYS,
  type MetaFeedDeviceRow,
  type MetaFeedImages,
  type SoldInventoryRow,
} from './meta-catalog-feed'

/**
 * Columns read from the public `public_stock` view. The view itself only
 * exposes available + published devices of active models and has no private
 * columns (purchase price, IMEI/serial, seller, notes). The explicit list is a
 * second safety net.
 */
const PUBLIC_STOCK_COLUMNS = [
  'device_id', 'model_id', 'category', 'brand', 'model_name',
  'supports_battery_health', 'supports_cycles', 'storage', 'color', 'size',
  'connectivity', 'chip', 'memory', 'case_type', 'case_material',
  'battery_health', 'battery_cycles', 'condition', 'has_box', 'has_cable',
  'has_invoice', 'original_parts', 'fully_functional', 'warranty_until',
  'listing_price', 'discount_price', 'created_at', 'custom_product_type',
  'custom_specs',
].join(', ')

/**
 * Columns read from `devices` for recently sold units (server-only client).
 * Explicit allowlist: never purchase_price, imei_serial, seller_client_id,
 * purchase_location, purchased_at or internal_notes.
 */
const SOLD_DEVICE_COLUMNS = [
  'id', 'model_id', 'storage', 'color', 'size', 'connectivity', 'chip',
  'memory', 'case_type', 'case_material', 'battery_health', 'battery_cycles',
  'condition', 'has_box', 'has_cable', 'has_invoice', 'original_parts',
  'fully_functional', 'warranty_until', 'listing_price', 'discount_price',
  'created_at', 'custom_product_type', 'custom_specs',
  'device_models!inner(category, brand, name, supports_battery_health, supports_cycles)',
].join(', ')

/** Requested page size. The server may cap it lower (PostgREST max-rows); paging follows the exact count. */
const PAGE_SIZE = 1000
/** Upper bound of pages per query, as a guard against an endless loop. */
const MAX_PAGES = 100
const IN_FILTER_CHUNK = 80

export class MetaFeedSourceError extends Error {
  constructor(public readonly stage: string, cause?: unknown) {
    super(`Meta feed source failed at ${stage}`)
    this.name = 'MetaFeedSourceError'
    this.cause = cause
  }
}

export type MetaFeedSourceData = {
  /** Available + published units from the public view (all pages). */
  inStock: MetaFeedDeviceRow[]
  /** Published units sold in the last SOLD_RETENTION_DAYS days (all pages). */
  outOfStock: MetaFeedDeviceRow[]
  images: MetaFeedImages
  /** Independent count of available + published devices of active models. */
  verifiedAvailableCount: number
}

type PageResult<T> = { data: T[] | null; error: unknown; count: number | null }

/**
 * Reads every row of a query, page by page, using the exact row count
 * returned by PostgREST. The server may return fewer rows per page than
 * requested (max-rows setting), so paging continues until the count is
 * reached. Any error, a missing count, an empty page before the end or a
 * count that changes between pages throws: the feed is never built from a
 * partial read.
 */
async function fetchAllRows<T>(
  stage: string,
  page: (from: number, to: number) => PromiseLike<PageResult<T>>
): Promise<T[]> {
  const rows: T[] = []
  let expected: number | null = null

  for (let i = 0; i < MAX_PAGES; i++) {
    const from = rows.length
    const { data, error, count } = await page(from, from + PAGE_SIZE - 1)
    if (error || !Array.isArray(data) || typeof count !== 'number') {
      throw new MetaFeedSourceError(stage, error)
    }
    if (expected === null) expected = count
    else if (count !== expected) throw new MetaFeedSourceError(`${stage}:count_changed`)

    rows.push(...data)
    if (rows.length >= expected) {
      if (rows.length !== expected) throw new MetaFeedSourceError(`${stage}:overflow`)
      return rows
    }
    if (data.length === 0) throw new MetaFeedSourceError(`${stage}:short_page`)
  }
  throw new MetaFeedSourceError(`${stage}:too_many_pages`)
}

/** Every Supabase request bypasses any HTTP/data cache: the feed must be live. */
const noStoreFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: 'no-store' })

type ImageRow = { device_id: string | null; storage_path: string | null }

function addPublicUrls(supabase: SupabaseClient, rows: ImageRow[], target: Map<string, string[]>) {
  for (const image of rows) {
    if (!image.device_id || !image.storage_path) continue
    const { data } = supabase.storage.from('device-images').getPublicUrl(image.storage_path)
    if (!data?.publicUrl) continue
    const list = target.get(image.device_id) ?? []
    list.push(data.publicUrl)
    target.set(image.device_id, list)
  }
}

async function loadPublicCatalogue(supabase: SupabaseClient) {
  const [inStock, deviceImageRows, catalogImageRows] = await Promise.all([
    fetchAllRows<MetaFeedDeviceRow>('public_stock', (from, to) =>
      supabase
        .from('public_stock')
        .select(PUBLIC_STOCK_COLUMNS, { count: 'exact' })
        .order('created_at', { ascending: false })
        .order('device_id', { ascending: true })
        .range(from, to) as unknown as PromiseLike<PageResult<MetaFeedDeviceRow>>
    ),
    fetchAllRows<ImageRow>('public_device_images', (from, to) =>
      supabase
        .from('public_device_images')
        .select('device_id, storage_path, position', { count: 'exact' })
        .order('device_id', { ascending: true })
        .order('position', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    ),
    fetchAllRows<{ model_id: string | null; color: string | null; storage_path: string | null }>('device_model_catalog_images', (from, to) =>
      supabase
        .from('device_model_catalog_images')
        .select('model_id, color, storage_path', { count: 'exact' })
        .order('id', { ascending: true })
        .range(from, to)
    ),
  ])

  const deviceImages = new Map<string, string[]>()
  addPublicUrls(supabase, deviceImageRows, deviceImages)

  const catalogImages = new Map<string, string>()
  for (const image of catalogImageRows) {
    if (!image.model_id || !image.storage_path) continue
    const { data } = supabase.storage.from('model-images').getPublicUrl(image.storage_path)
    if (!data?.publicUrl) continue
    catalogImages.set(`${image.model_id}|${image.color || ''}`, data.publicUrl)
  }

  return { inStock, deviceImages, catalogImages }
}

async function countAvailablePublishedDevices(admin: SupabaseClient): Promise<number> {
  const { count, error } = await admin
    .from('devices')
    .select('id, device_models!inner(active)', { count: 'exact', head: true })
    .eq('status', 'available')
    .eq('is_published', true)
    .eq('device_models.active', true)
  if (error || typeof count !== 'number') throw new MetaFeedSourceError('verification_count', error)
  return count
}

async function loadRecentlySold(admin: SupabaseClient, now: Date) {
  const cutoff = new Date(now.getTime() - SOLD_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const soldRows = await fetchAllRows<SoldInventoryRow>('recently_sold', (from, to) =>
    admin
      .from('devices')
      .select(SOLD_DEVICE_COLUMNS, { count: 'exact' })
      .eq('status', 'sold')
      // A sale never changes is_published, so this keeps only units that were visible to the public.
      .eq('is_published', true)
      .gte('updated_at', cutoff)
      .order('updated_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to) as unknown as PromiseLike<PageResult<SoldInventoryRow>>
  )

  const rows = soldRows
    .map(mapSoldInventoryRow)
    .filter((row): row is MetaFeedDeviceRow => row !== null)

  const imageRows: ImageRow[] = []
  const ids = rows.map(row => row.device_id)
  for (let i = 0; i < ids.length; i += IN_FILTER_CHUNK) {
    const chunk = ids.slice(i, i + IN_FILTER_CHUNK)
    imageRows.push(...await fetchAllRows<ImageRow>('recently_sold_images', (from, to) =>
      admin
        .from('device_images')
        .select('device_id, storage_path, position', { count: 'exact' })
        .in('device_id', chunk)
        .order('device_id', { ascending: true })
        .order('position', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    ))
  }

  return { rows, imageRows }
}

/**
 * Loads everything the feed needs. Every query is mandatory and fully paged:
 *
 * - The public catalogue (publishable key, no cookies, RLS-hardened views).
 * - The server-only checks (independent count and recently sold units) with
 *   the service role and explicit column lists.
 *
 * Any failure (including a missing service role key) THROWS, so the route
 * answers 503 and Meta keeps the catalogue unchanged instead of receiving a
 * possibly incomplete file.
 */
export async function getMetaFeedSourceData(now: Date = new Date()): Promise<MetaFeedSourceData> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!supabaseUrl || !publishableKey) {
    throw new MetaFeedSourceError('config')
  }

  const supabase = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: noStoreFetch },
  })

  let admin: SupabaseClient
  try {
    admin = createSupabaseAdminClient({ fetch: noStoreFetch })
  } catch {
    throw new MetaFeedSourceError('service_role_config')
  }

  const [publicCatalogue, verifiedAvailableCount, sold] = await Promise.all([
    loadPublicCatalogue(supabase),
    countAvailablePublishedDevices(admin),
    loadRecentlySold(admin, now),
  ])

  const deviceImages = publicCatalogue.deviceImages
  addPublicUrls(supabase, sold.imageRows, deviceImages)

  return {
    inStock: publicCatalogue.inStock,
    outOfStock: sold.rows,
    images: { deviceImages, catalogImages: publicCatalogue.catalogImages },
    verifiedAvailableCount,
  }
}
