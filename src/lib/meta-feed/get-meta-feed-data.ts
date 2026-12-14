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

const MAX_SOLD_ITEMS = 200
const IN_FILTER_CHUNK = 80

export class MetaFeedSourceError extends Error {
  constructor(public readonly stage: string, cause?: unknown) {
    super(`Meta feed source failed at ${stage}`)
    this.name = 'MetaFeedSourceError'
    this.cause = cause
  }
}

export type MetaFeedSourceData = {
  /** Available + published units from the public view. */
  inStock: MetaFeedDeviceRow[]
  /** Published units sold in the last SOLD_RETENTION_DAYS days. */
  outOfStock: MetaFeedDeviceRow[]
  images: MetaFeedImages
  /** Independent count of available + published devices, or null if unavailable. */
  verifiedAvailableCount: number | null
  /** Optional server-side steps that could not run (never contains secrets). */
  degraded: string[]
}

/** Every Supabase request bypasses any HTTP/data cache: the feed must be live. */
const noStoreFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: 'no-store' })

function addPublicUrls(
  supabase: SupabaseClient,
  rows: { device_id: string | null; storage_path: string | null }[],
  target: Map<string, string[]>
) {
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
  const [stockResult, deviceImagesResult, catalogImagesResult] = await Promise.all([
    supabase
      .from('public_stock')
      .select(PUBLIC_STOCK_COLUMNS)
      .order('created_at', { ascending: false })
      .order('device_id', { ascending: true }),
    supabase
      .from('public_device_images')
      .select('device_id, storage_path, position')
      .order('position', { ascending: true }),
    supabase
      .from('device_model_catalog_images')
      .select('model_id, color, storage_path'),
  ])

  if (stockResult.error || !Array.isArray(stockResult.data)) {
    throw new MetaFeedSourceError('public_stock', stockResult.error)
  }
  if (deviceImagesResult.error || !Array.isArray(deviceImagesResult.data)) {
    throw new MetaFeedSourceError('public_device_images', deviceImagesResult.error)
  }
  if (catalogImagesResult.error || !Array.isArray(catalogImagesResult.data)) {
    throw new MetaFeedSourceError('device_model_catalog_images', catalogImagesResult.error)
  }

  const deviceImages = new Map<string, string[]>()
  addPublicUrls(supabase, deviceImagesResult.data, deviceImages)

  const catalogImages = new Map<string, string>()
  for (const image of catalogImagesResult.data) {
    if (!image.model_id || !image.storage_path) continue
    const { data } = supabase.storage.from('model-images').getPublicUrl(image.storage_path)
    if (!data?.publicUrl) continue
    catalogImages.set(`${image.model_id}|${image.color || ''}`, data.publicUrl)
  }

  return {
    inStock: stockResult.data as unknown as MetaFeedDeviceRow[],
    deviceImages,
    catalogImages,
  }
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
  const { data, error } = await admin
    .from('devices')
    .select(SOLD_DEVICE_COLUMNS)
    .eq('status', 'sold')
    // A sale never changes is_published, so this keeps only units that were visible to the public.
    .eq('is_published', true)
    .gte('updated_at', cutoff)
    .order('updated_at', { ascending: false })
    .limit(MAX_SOLD_ITEMS)
  if (error || !Array.isArray(data)) throw new MetaFeedSourceError('recently_sold', error)

  const rows = (data as unknown as SoldInventoryRow[])
    .map(mapSoldInventoryRow)
    .filter((row): row is MetaFeedDeviceRow => row !== null)

  const imageRows: { device_id: string | null; storage_path: string | null }[] = []
  const ids = rows.map(row => row.device_id)
  for (let i = 0; i < ids.length; i += IN_FILTER_CHUNK) {
    const { data: images, error: imagesError } = await admin
      .from('device_images')
      .select('device_id, storage_path, position')
      .in('device_id', ids.slice(i, i + IN_FILTER_CHUNK))
      .order('position', { ascending: true })
    if (imagesError || !Array.isArray(images)) throw new MetaFeedSourceError('recently_sold_images', imagesError)
    imageRows.push(...images)
  }

  return { rows, imageRows }
}

/**
 * Loads everything the feed needs.
 *
 * - The public catalogue (publishable key, no cookies, RLS-hardened views) is
 *   mandatory: any failure THROWS so the route answers 503 and Meta keeps the
 *   catalogue unchanged instead of receiving a truncated file.
 * - The server-only checks (independent count and recently sold units) use the
 *   service role with explicit column lists. If they fail, the result is marked
 *   as degraded and `decideFeed` refuses to publish an unverifiable empty feed.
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

  const degraded: string[] = []
  let admin: SupabaseClient | null = null
  try {
    admin = createSupabaseAdminClient({ fetch: noStoreFetch })
  } catch {
    degraded.push('service_role_unavailable')
  }

  const [publicCatalogue, countResult, soldResult] = await Promise.all([
    loadPublicCatalogue(supabase),
    admin ? countAvailablePublishedDevices(admin).then(value => ({ value }), () => null) : Promise.resolve(null),
    admin ? loadRecentlySold(admin, now).then(value => ({ value }), () => null) : Promise.resolve(null),
  ])

  if (admin && !countResult) degraded.push('verification_count_failed')
  if (admin && !soldResult) degraded.push('recently_sold_failed')

  const deviceImages = publicCatalogue.deviceImages
  if (soldResult) {
    addPublicUrls(supabase, soldResult.value.imageRows, deviceImages)
  }

  return {
    inStock: publicCatalogue.inStock,
    outOfStock: soldResult?.value.rows ?? [],
    images: { deviceImages, catalogImages: publicCatalogue.catalogImages },
    verifiedAvailableCount: countResult?.value ?? null,
    degraded,
  }
}
