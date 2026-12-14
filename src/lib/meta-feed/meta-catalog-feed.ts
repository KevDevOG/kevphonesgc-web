/**
 * Meta Commerce Manager catalog feed (CSV) — pure, dependency-free logic.
 *
 * This module never talks to Supabase. It receives inventory rows that have
 * already been read with explicit column lists and turns them into Meta
 * catalog items. Keeping it pure makes it testable with `node --test` and
 * guarantees that the output can only contain the fields listed in
 * META_FEED_COLUMNS (allowlist): no purchase prices, profits, IMEI, serial
 * numbers, internal notes or customer data can ever reach the feed.
 *
 * Field reference: https://developers.facebook.com/docs/commerce-platform/catalog/fields/
 */

export type MetaFeedDeviceRow = {
  device_id: string
  model_id: string
  category: string
  brand: string | null
  model_name: string | null
  supports_battery_health: boolean | null
  supports_cycles: boolean | null
  storage: string | null
  color: string | null
  size: string | null
  connectivity: string | null
  chip: string | null
  memory: string | null
  case_type: string | null
  case_material: string | null
  battery_health: number | null
  battery_cycles: number | null
  condition: string
  has_box: boolean | null
  has_cable: boolean | null
  has_invoice: boolean | null
  original_parts: boolean | null
  fully_functional: boolean | null
  warranty_until: string | null
  listing_price: number | string | null
  discount_price: number | string | null
  created_at: string
  custom_product_type: string | null
  custom_specs: Record<string, unknown> | string | null
}

/**
 * Raw `devices` row with its embedded `device_models` row, as returned by
 * PostgREST for recently sold units (server-only, explicit column list).
 */
export type SoldInventoryRow = Omit<MetaFeedDeviceRow, 'device_id' | 'category' | 'brand' | 'model_name' | 'supports_battery_health' | 'supports_cycles'> & {
  id: string
  device_models: {
    category: string
    brand: string | null
    name: string | null
    supports_battery_health: boolean | null
    supports_cycles: boolean | null
  } | null
}

/** Ordered list of public image URLs for each device (real photos first). */
export type MetaFeedImages = {
  /** device_id -> real photo URLs already sorted by position */
  deviceImages: Map<string, string[]>
  /** "model_id|color" or "model_id|__default__" -> catalogue reference image */
  catalogImages: Map<string, string>
}

export type MetaFeedAvailability = 'in stock' | 'out of stock'

export type MetaFeedItem = {
  id: string
  title: string
  description: string
  availability: MetaFeedAvailability
  condition: 'new' | 'used'
  price: string
  link: string
  image_link: string
  additional_image_link: string
  brand: string
  color: string
  product_type: string
  custom_label_0: string
  custom_label_1: string
  custom_label_2: string
  custom_label_3: string
}

export type MetaFeedSkip = {
  id: string
  reason: 'missing_price' | 'missing_image' | 'missing_brand' | 'missing_title' | 'invalid_id'
  availability: MetaFeedAvailability
}

export type MetaFeedBuildResult = {
  items: MetaFeedItem[]
  skipped: MetaFeedSkip[]
}

export type MetaFeedBuildOptions = {
  /** Public site origin, e.g. https://kevphones.es (no trailing slash needed). */
  siteUrl: string
  /** Reference date used to decide whether a warranty is still active. */
  now?: Date
}

/**
 * Column order of the CSV. This is the ONLY data that leaves the server.
 *
 * `sale_price` is deliberately NOT used: `price` is always the price the
 * customer pays today. Removing a discount therefore just changes `price`,
 * which Meta always overwrites, instead of relying on Meta clearing an empty
 * `sale_price` cell (behaviour not documented for file uploads).
 */
export const META_FEED_COLUMNS: readonly (keyof MetaFeedItem)[] = [
  'id',
  'title',
  'description',
  'availability',
  'condition',
  'price',
  'link',
  'image_link',
  'additional_image_link',
  'brand',
  'color',
  'product_type',
  'custom_label_0',
  'custom_label_1',
  'custom_label_2',
  'custom_label_3',
]

/** Sold units stay in the feed as "out of stock" for this many days. */
export const SOLD_RETENTION_DAYS = 30

const MAX_TITLE_LENGTH = 150
const MAX_DESCRIPTION_LENGTH = 5000
const MAX_ADDITIONAL_IMAGES = 10
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Formats that browsers and Meta cannot render reliably (iPhone photos). */
const UNSUPPORTED_IMAGE_EXTENSIONS = /\.(heic|heif)$/i

const CONDITION_LABELS: Record<string, string> = {
  sealed: 'Precintado',
  like_new: 'Como nuevo',
  good: 'Buen estado',
  marked: 'Con marcas',
}

const CATEGORY_LABELS: Record<string, string> = {
  iphone: 'Móviles > iPhone',
  apple_watch: 'Relojes inteligentes > Apple Watch',
  airpods: 'Auriculares > AirPods',
  ipad: 'Tablets > iPad',
  macbook: 'Portátiles > MacBook',
  ps5: 'Consolas > PlayStation 5',
  nintendo_switch: 'Consolas > Nintendo Switch',
  other: 'Otros dispositivos',
}

const OTHER_PRODUCT_TYPE_LABELS: Record<string, string> = {
  android_phone: 'Móviles > Android',
  laptop: 'Portátiles',
  desktop_pc: 'Ordenadores de sobremesa',
  tablet: 'Tablets',
  console: 'Consolas',
  other: 'Otros dispositivos',
}

/** Collapses whitespace/control characters so every value is a single clean line. */
export function cleanText(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value
  return `${value.slice(0, max - 1).trimEnd()}…`
}

/** Parses a numeric price coming from PostgREST (numeric may arrive as string). */
export function parsePrice(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  return Math.round(parsed * 100) / 100
}

/** Meta price format: "1234.50 EUR". */
export function formatMetaPrice(amount: number): string {
  return `${amount.toFixed(2)} EUR`
}

function formatEuros(amount: number): string {
  return `${Number.isInteger(amount) ? amount : amount.toFixed(2)} €`
}

/**
 * Same rule as the public catalogue: a discount, when present, is what the
 * customer pays. `previous` is only set when the discount really lowers the price.
 */
export function resolvePrice(device: Pick<MetaFeedDeviceRow, 'listing_price' | 'discount_price'>): { current: number; previous: number | null } | null {
  const listing = parsePrice(device.listing_price)
  const discount = parsePrice(device.discount_price)
  const current = discount ?? listing
  if (current === null) return null
  const previous = discount !== null && listing !== null && discount < listing ? listing : null
  return { current, previous }
}

/** Sealed units are new; every other grade is a used (second-hand) device. */
export function mapCondition(condition: string): 'new' | 'used' {
  return condition === 'sealed' ? 'new' : 'used'
}

function normalizeKey(key: string): string {
  return key.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()
}

/**
 * custom_specs accepts free-form rows in the admin ("+ Añadir especificación"),
 * so only well-known hardware specification keys are exported to Meta. Any
 * other key (e.g. "IMEI", "Nº serie", "Precio compra", "Cliente", "Notas")
 * is dropped. Keys are compared without case or accents.
 */
const PUBLIC_SPEC_KEYS = new Set([
  'ram', 'memoria', 'memoria ram',
  'almacenamiento', 'capacidad',
  'color',
  'procesador', 'cpu', 'chip',
  'grafica', 'gpu', 'tarjeta grafica',
  'tamano de pantalla', 'pantalla', 'resolucion',
  'placa base', 'fuente de alimentacion',
  'sistema operativo', 'conectividad', 'bateria', 'camara',
  'tamano', 'peso', 'dimensiones',
])

const MAX_SPEC_VALUE_LENGTH = 80

/**
 * Even for allowed keys, values that look like identifiers or contact/money
 * data are dropped: 8+ consecutive digits (IMEI, serial, phone), e-mails,
 * URLs and currency amounts.
 */
export function isSafeSpecValue(value: string): boolean {
  if (!value || value.length > MAX_SPEC_VALUE_LENGTH) return false
  if (/\d{8,}/.test(value.replace(/[\s.-]/g, ''))) return false
  if (/@/.test(value)) return false
  if (/https?:|www\./i.test(value)) return false
  if (/[€$£]|\beur(os?)?\b/i.test(value)) return false
  return true
}

export function isPublicSpecKey(key: string): boolean {
  return PUBLIC_SPEC_KEYS.has(normalizeKey(key))
}

export function parseCustomSpecs(specs: MetaFeedDeviceRow['custom_specs']): Record<string, string> {
  let source: unknown = specs
  if (typeof specs === 'string') {
    try {
      source = JSON.parse(specs)
    } catch {
      return {}
    }
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {}

  const result: Record<string, string> = {}
  for (const [key, val] of Object.entries(source as Record<string, unknown>)) {
    if (val === null || val === undefined || typeof val === 'object') continue
    const cleanKey = cleanText(key)
    const cleanVal = cleanText(val)
    if (!cleanKey || !cleanVal) continue
    if (!isPublicSpecKey(cleanKey) || !isSafeSpecValue(cleanVal)) continue
    result[cleanKey] = cleanVal
  }
  return result
}

export function isWarrantyActive(warrantyUntil: string | null, now: Date): boolean {
  if (!warrantyUntil || !/^\d{4}-\d{2}-\d{2}$/.test(warrantyUntil)) return false
  const [year, month, day] = warrantyUntil.split('-').map(Number)
  const expiry = new Date(Date.UTC(year, month - 1, day))
  if (
    expiry.getUTCFullYear() !== year ||
    expiry.getUTCMonth() !== month - 1 ||
    expiry.getUTCDate() !== day
  ) return false
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return expiry.getTime() >= today
}

function getDisplayName(device: MetaFeedDeviceRow): string {
  const modelName = cleanText(device.model_name)
  const brand = cleanText(device.brand)
  if (device.category !== 'other' || !brand) return modelName
  if (modelName.toLowerCase().startsWith(brand.toLowerCase())) return modelName
  return `${brand} ${modelName}`.trim()
}

function getIdentitySpecs(device: MetaFeedDeviceRow): string[] {
  const specs =
    device.category === 'apple_watch'
      ? [device.size, device.connectivity, device.case_material]
      : device.category === 'airpods'
      ? [device.case_type, device.color]
      : device.category === 'ipad'
      ? [device.storage, device.connectivity, device.color]
      : [device.storage, device.color]
  return specs.map(cleanText).filter(Boolean)
}

export function buildTitle(device: MetaFeedDeviceRow): string {
  const name = getDisplayName(device)
  if (!name) return ''
  const parts = [name, ...getIdentitySpecs(device)]
  const grade = device.condition === 'sealed' ? 'Nuevo precintado' : 'Seminuevo'
  return truncate(`${parts.join(' ')} · ${grade}`, MAX_TITLE_LENGTH)
}

function hasBatteryHealth(device: MetaFeedDeviceRow): boolean {
  return device.supports_battery_health === true &&
    typeof device.battery_health === 'number' &&
    Number.isFinite(device.battery_health)
}

export function buildDescription(device: MetaFeedDeviceRow, now: Date, availability: MetaFeedAvailability = 'in stock'): string {
  const sentences: string[] = []
  const name = getDisplayName(device)
  const conditionLabel = CONDITION_LABELS[device.condition] || cleanText(device.condition)

  if (availability === 'out of stock') {
    sentences.push('Vendido: esta unidad ya no está disponible. Consulta el stock actual en kevphones.es.')
  }

  if (device.condition === 'sealed') {
    sentences.push(`${name} nuevo y precintado.`)
  } else {
    sentences.push(`${name} de segunda mano revisado. Estado: ${conditionLabel}.`)
  }

  const specRows: string[] = []
  const storage = cleanText(device.storage)
  const color = cleanText(device.color)
  if (storage) specRows.push(`Almacenamiento: ${storage}`)
  if (color) specRows.push(`Color: ${color}`)
  if (cleanText(device.size)) specRows.push(`Tamaño: ${cleanText(device.size)}`)
  if (cleanText(device.connectivity)) specRows.push(`Conectividad: ${cleanText(device.connectivity)}`)
  if (cleanText(device.chip)) specRows.push(`Chip: ${cleanText(device.chip)}`)
  if (cleanText(device.memory)) specRows.push(`Memoria: ${cleanText(device.memory)}`)
  if (cleanText(device.case_material)) specRows.push(`Material de caja: ${cleanText(device.case_material)}`)
  if (cleanText(device.case_type)) specRows.push(`Estuche: ${cleanText(device.case_type)}`)

  if (device.category === 'other') {
    for (const [key, val] of Object.entries(parseCustomSpecs(device.custom_specs))) {
      const lower = key.toLowerCase()
      if ((lower === 'almacenamiento' || lower === 'capacidad') && storage) continue
      if (lower === 'color' && color) continue
      specRows.push(`${key}: ${val}`)
    }
  }
  if (specRows.length > 0) sentences.push(`${specRows.join('. ')}.`)

  if (hasBatteryHealth(device)) {
    sentences.push(`Salud de batería: ${device.battery_health}%.`)
  }
  if (device.supports_cycles === true && typeof device.battery_cycles === 'number' && Number.isFinite(device.battery_cycles)) {
    sentences.push(`Ciclos de batería: ${device.battery_cycles}.`)
  }

  const included = [
    device.has_box ? 'caja' : null,
    device.has_cable ? 'cable' : null,
    device.has_invoice ? 'factura' : null,
  ].filter((value): value is string => value !== null)
  if (included.length > 0) sentences.push(`Incluye ${included.join(', ')}.`)

  if (device.condition !== 'sealed') {
    if (device.original_parts === true) sentences.push('Piezas originales.')
    if (device.fully_functional === true) sentences.push('Funcionamiento completo comprobado.')
  }
  if (isWarrantyActive(device.warranty_until, now)) {
    sentences.push(`Garantía oficial hasta ${device.warranty_until}.`)
  }

  if (availability === 'in stock') {
    const price = resolvePrice(device)
    if (price?.previous) {
      sentences.push(`Precio rebajado: antes ${formatEuros(price.previous)}, ahora ${formatEuros(price.current)}.`)
    }
    sentences.push('Unidad única disponible en KevPhonesGC, Gran Canaria. Consulta por WhatsApp.')
  }

  return truncate(cleanText(sentences.join(' ')), MAX_DESCRIPTION_LENGTH)
}

function getProductType(device: MetaFeedDeviceRow): string {
  if (device.category === 'other') {
    const type = cleanText(device.custom_product_type)
    return OTHER_PRODUCT_TYPE_LABELS[type] || CATEGORY_LABELS.other
  }
  return CATEGORY_LABELS[device.category] || CATEGORY_LABELS.other
}

/** Only absolute http(s) URLs Meta can fetch, without separators that break the CSV list, and in a supported format. */
export function isUsableImageUrl(url: string): boolean {
  if (!url || /[\s,]/.test(url)) return false
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    if (parsed.username || parsed.password) return false
    return !UNSUPPORTED_IMAGE_EXTENSIONS.test(parsed.pathname)
  } catch {
    return false
  }
}

export function resolveImages(device: MetaFeedDeviceRow, images: MetaFeedImages): string[] {
  const urls: string[] = []
  const seen = new Set<string>()
  const push = (url: string | undefined | null) => {
    if (!url || seen.has(url) || !isUsableImageUrl(url)) return
    seen.add(url)
    urls.push(url)
  }

  for (const url of images.deviceImages.get(device.device_id) || []) push(url)

  const colorKey = `${device.model_id}|${device.color || ''}`
  const defaultKey = `${device.model_id}|__default__`
  push((device.color ? images.catalogImages.get(colorKey) : null) || images.catalogImages.get(defaultKey))

  return urls
}

export function buildProductLink(siteUrl: string, deviceId: string): string {
  const base = siteUrl.replace(/\/+$/, '')
  return `${base}/stock?producto=${encodeURIComponent(deviceId)}`
}

export function buildMetaFeedItem(
  device: MetaFeedDeviceRow,
  images: MetaFeedImages,
  options: MetaFeedBuildOptions,
  availability: MetaFeedAvailability = 'in stock'
): MetaFeedItem | MetaFeedSkip {
  const id = cleanText(device.device_id)
  if (!UUID_PATTERN.test(id)) return { id, reason: 'invalid_id', availability }

  const title = buildTitle(device)
  if (!title) return { id, reason: 'missing_title', availability }

  const brand = cleanText(device.brand)
  if (!brand) return { id, reason: 'missing_brand', availability }

  const price = resolvePrice(device)
  if (price === null) return { id, reason: 'missing_price', availability }

  const imageUrls = resolveImages(device, images)
  if (imageUrls.length === 0) return { id, reason: 'missing_image', availability }

  const now = options.now ?? new Date()
  const conditionLabel = CONDITION_LABELS[device.condition] || cleanText(device.condition)

  return {
    id,
    title,
    description: buildDescription(device, now, availability),
    availability,
    condition: mapCondition(device.condition),
    price: formatMetaPrice(price.current),
    link: buildProductLink(options.siteUrl, id),
    image_link: imageUrls[0],
    additional_image_link: imageUrls.slice(1, 1 + MAX_ADDITIONAL_IMAGES).join(','),
    brand,
    color: cleanText(device.color),
    product_type: getProductType(device),
    custom_label_0: cleanText(device.storage),
    custom_label_1: hasBatteryHealth(device) ? `Batería ${device.battery_health}%` : '',
    custom_label_2: conditionLabel,
    custom_label_3: device.condition === 'sealed' ? 'Nuevo' : 'Usado',
  }
}

function isSkip(value: MetaFeedItem | MetaFeedSkip): value is MetaFeedSkip {
  return 'reason' in value
}

/**
 * Builds feed items. Each physical unit is exactly one item keyed by its
 * persistent device UUID, so duplicated rows can never create duplicated
 * products. Available units always win over sold ones with the same id.
 */
export function buildMetaFeedItems(
  inStock: MetaFeedDeviceRow[],
  images: MetaFeedImages,
  options: MetaFeedBuildOptions,
  outOfStock: MetaFeedDeviceRow[] = []
): MetaFeedBuildResult {
  const items: MetaFeedItem[] = []
  const skipped: MetaFeedSkip[] = []
  const seenIds = new Set<string>()

  const add = (device: MetaFeedDeviceRow, availability: MetaFeedAvailability) => {
    const key = cleanText(device.device_id).toLowerCase()
    if (seenIds.has(key)) return
    const result = buildMetaFeedItem(device, images, options, availability)
    if (isSkip(result)) {
      skipped.push(result)
      return
    }
    seenIds.add(key)
    items.push(result)
  }

  for (const device of inStock) add(device, 'in stock')
  for (const device of outOfStock) add(device, 'out of stock')

  return { items, skipped }
}

/** Maps a sold `devices` row (with embedded model) to the feed row shape. Returns null if the model is missing. */
export function mapSoldInventoryRow(row: SoldInventoryRow): MetaFeedDeviceRow | null {
  const model = row.device_models
  if (!model) return null
  return {
    device_id: row.id,
    model_id: row.model_id,
    category: model.category,
    brand: model.brand,
    model_name: model.name,
    supports_battery_health: model.supports_battery_health,
    supports_cycles: model.supports_cycles,
    storage: row.storage,
    color: row.color,
    size: row.size,
    connectivity: row.connectivity,
    chip: row.chip,
    memory: row.memory,
    case_type: row.case_type,
    case_material: row.case_material,
    battery_health: row.battery_health,
    battery_cycles: row.battery_cycles,
    condition: row.condition,
    has_box: row.has_box,
    has_cable: row.has_cable,
    has_invoice: row.has_invoice,
    original_parts: row.original_parts,
    fully_functional: row.fully_functional,
    warranty_until: row.warranty_until,
    listing_price: row.listing_price,
    discount_price: row.discount_price,
    created_at: row.created_at,
    custom_product_type: row.custom_product_type,
    custom_specs: row.custom_specs,
  }
}

/** RFC 4180 field escaping. */
export function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

export function serializeMetaFeedCsv(items: MetaFeedItem[]): string {
  const lines = [META_FEED_COLUMNS.join(',')]
  for (const item of items) {
    lines.push(META_FEED_COLUMNS.map(column => escapeCsvField(item[column])).join(','))
  }
  return `${lines.join('\r\n')}\r\n`
}

export type FeedDecisionInput = {
  /** Rows returned by the public `public_stock` view (query succeeded, all pages). */
  publicRowCount: number
  /** Independent server-side count of available + published devices of active models. */
  verifiedAvailableCount: number
}

export type FeedDecision =
  | { serve: true; emptyInventory: boolean }
  | { serve: false; reason: 'incomplete_public_view' }

/**
 * Distinguishes the situations that matter before handing a file to a Meta
 * "Replace" schedule (which deletes every product missing from it):
 *
 * - Query failure (any query, including the verification count and the
 *   recently sold units): handled before this function → the route answers 503.
 * - Incomplete answer: the public view returned fewer units than the
 *   inventory really has (RLS/grant change, row limit, race) → refuse.
 * - Legitimate zero: the public view returned 0 AND the independent count
 *   confirms 0 → serve (sold units still appear as "out of stock").
 */
export function decideFeed({ publicRowCount, verifiedAvailableCount }: FeedDecisionInput): FeedDecision {
  if (publicRowCount < verifiedAvailableCount) {
    return { serve: false, reason: 'incomplete_public_view' }
  }
  return { serve: true, emptyInventory: publicRowCount === 0 }
}

/** Up to this many available units may be skipped (no photo, no price…) before the feed is refused. */
export const MAX_SKIPPED_ABSOLUTE = 3
/** …or this share of the available units, whichever is larger. */
export const MAX_SKIPPED_RATIO = 0.25

export type SkipDecision =
  | { serve: true }
  | { serve: false; reason: 'too_many_skipped'; skippedInStock: number; limit: number }

/**
 * Skipped units are missing from the file, so a Replace upload deletes them.
 * One or two units without a photo is normal day-to-day; many at once points
 * to a systemic problem (storage, data migration…) that would wipe a large
 * part of the catalogue, so the whole feed is refused instead (503) and Meta
 * keeps the previous catalogue until it is fixed.
 */
export function assessSkippedItems(inStockRowCount: number, skipped: MetaFeedSkip[]): SkipDecision {
  const skippedInStock = skipped.filter(skip => skip.availability === 'in stock').length
  const limit = Math.min(
    Math.max(MAX_SKIPPED_ABSOLUTE, Math.floor(inStockRowCount * MAX_SKIPPED_RATIO)),
    // Never allow every available unit to disappear at once.
    Math.max(inStockRowCount - 1, 0)
  )
  if (skippedInStock > limit) {
    return { serve: false, reason: 'too_many_skipped', skippedInStock, limit }
  }
  return { serve: true }
}
