/** Public data of a device in stock: only columns of the `public_stock` and `public_device_images` views. */
export type PublicStockItem = {
  id: string
  model_id: string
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
  has_box: boolean
  has_cable: boolean
  has_invoice: boolean
  original_parts: boolean
  fully_functional: boolean
  warranty_until: string | null
  listing_price: number | null
  discount_price: number | null
  created_at: string
  model_name: string
  brand: string
  category: string
  supports_battery_health: boolean
  supports_cycles: boolean
  catalog_image_url: string | null
  real_images: { id: string, url: string, position: number }[]
  custom_product_type?: string | null
  custom_specs?: Record<string, string> | string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Only the form in which the links are written, so that each device has a single URL. */
export function isDeviceId(value: string): boolean {
  return UUID.test(value)
}

export function getDevicePath(id: string): string {
  return `/stock/producto/${id}`
}

const CONDITION_LABELS: Record<string, string> = {
  sealed: 'Precintado',
  like_new: 'Como nuevo',
  good: 'Buen estado',
  marked: 'Con marcas'
}

export function getConditionLabel(condition: string): string | undefined {
  return CONDITION_LABELS[condition]
}

const OTHER_PRODUCT_TYPES: Record<string, string> = {
  android_phone: 'Móvil Android',
  laptop: 'Portátil',
  desktop_pc: 'PC sobremesa',
  tablet: 'Tablet',
  console: 'Consola',
  other: 'Otro'
}

/** Type of a device of the "other" category, or null for the rest. */
export function getProductTypeLabel(device: PublicStockItem): string | null {
  const type = device.category === 'other' ? device.custom_product_type : null
  if (!type) return null
  return OTHER_PRODUCT_TYPES[type] || type
}

export function getDeviceTitle(device: PublicStockItem): string {
  const modelName = device.model_name || ''
  if (device.category !== 'other') {
    return modelName
  }
  const brand = (device.brand || '').trim()
  if (!brand) return modelName
  if (modelName.toLowerCase().startsWith(brand.toLowerCase())) {
    return modelName
  }
  return `${brand} ${modelName}`
}

/** Features that identify the unit, next to its title. */
export function getIdentitySpecs(device: PublicStockItem): string[] {
  const specs = device.category === 'apple_watch'
    ? [device.size, device.connectivity, device.case_material]
    : device.category === 'airpods'
    ? [device.case_type, device.color]
    : device.category === 'ipad'
    ? [device.storage, device.connectivity, device.color]
    : [device.storage, device.color]
  return specs.filter((spec): spec is string => !!spec)
}

/** Price in force, or null when the device has none. */
export function getEffectivePrice(device: PublicStockItem): number | null {
  return (device.discount_price ?? device.listing_price) || null
}

/** Exact price in euros. Only prices with cents show decimals: 800 €, but 799,99 €. */
export function formatPrice(price: number | null): string | null {
  return price
    ? new Intl.NumberFormat('es-ES', {
        style: 'currency',
        currency: 'EUR',
        minimumFractionDigits: Number.isInteger(price) ? 0 : 2,
        maximumFractionDigits: 2
      }).format(price)
    : null
}

// warranty_until is a SQL date (YYYY-MM-DD), valid through that entire local day.
export function getActiveWarrantyExpiry(warrantyUntil: string | null): Date | null {
  if (!warrantyUntil || !/^\d{4}-\d{2}-\d{2}$/.test(warrantyUntil)) return null

  const [year, month, day] = warrantyUntil.split('-').map(Number)
  const expiry = new Date(`${warrantyUntil}T00:00:00`)
  // Reject invalid dates, including values that JavaScript normalizes (e.g. February 31).
  if (
    expiry.getFullYear() !== year ||
    expiry.getMonth() !== month - 1 ||
    expiry.getDate() !== day
  ) return null

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return expiry >= today ? expiry : null
}

export function parseCustomSpecs(specs: PublicStockItem['custom_specs']): Record<string, string> {
  if (!specs) return {}
  if (typeof specs === 'string') {
    try {
      const parsed = JSON.parse(specs)
      return typeof parsed === 'object' && parsed !== null ? parsed : {}
    } catch {
      return {}
    }
  }
  return typeof specs === 'object' ? specs : {}
}

export type SpecRow = { label: string; value: string }

/** Storage, color and every custom feature of a device of the "other" category. */
function getCustomSpecRows(device: PublicStockItem): SpecRow[] {
  if (device.category !== 'other') return []
  const specs = parseCustomSpecs(device.custom_specs)
  const rows: SpecRow[] = []

  // Check if custom_specs has storage or color (case-insensitive check)
  const hasStorageInCustom = Object.keys(specs).some(
    k => k.trim().toLowerCase() === 'almacenamiento' || k.trim().toLowerCase() === 'capacidad'
  )
  const hasColorInCustom = Object.keys(specs).some(
    k => k.trim().toLowerCase() === 'color'
  )

  // Standard storage if available and not present in custom_specs
  if (device.storage && device.storage.trim() && !hasStorageInCustom) {
    rows.push({ label: 'Almacenamiento', value: device.storage.trim() })
  }

  // Standard color if available and not present in custom_specs
  if (device.color && device.color.trim() && !hasColorInCustom) {
    rows.push({ label: 'Color', value: device.color.trim() })
  }

  // All custom_specs key/values that are non-empty
  Object.entries(specs).forEach(([key, val]) => {
    if (val !== null && val !== undefined) {
      const valStr = String(val).trim()
      const keyStr = String(key).trim()
      if (keyStr && valStr) {
        rows.push({ label: keyStr, value: valStr })
      }
    }
  })

  return rows
}

export function getTechnicalSpecs(device: PublicStockItem): SpecRow[] {
  const rows: SpecRow[] = []
  if (device.category === 'other' && device.brand) rows.push({ label: 'Marca', value: device.brand })
  if (device.category !== 'other' && device.storage) rows.push({ label: 'Almacenamiento', value: device.storage })
  if (device.category !== 'other' && device.color) rows.push({ label: 'Color', value: device.color })
  if (device.size) rows.push({ label: 'Tamaño', value: device.size })
  if (device.connectivity) rows.push({ label: 'Conectividad', value: device.connectivity })
  if (device.case_material) rows.push({ label: 'Material de caja', value: device.case_material })
  if (device.case_type) rows.push({ label: 'Tipo de estuche', value: device.case_type })
  if (device.chip) rows.push({ label: 'Chip', value: device.chip })
  if (device.memory) rows.push({ label: 'Memoria', value: device.memory })
  if (device.supports_cycles && device.battery_cycles !== null) rows.push({ label: 'Ciclos', value: String(device.battery_cycles) })
  return [...rows, ...getCustomSpecRows(device)]
}

export type DevicePhoto = PublicStockItem['real_images'][number]

/** Photos without repetitions: the actual unit first, then the catalogue image as a reference. */
export function getDevicePhotos(device: PublicStockItem): DevicePhoto[] {
  const photos = [...(device.real_images ?? [])]
  if (device.catalog_image_url) photos.push({ id: 'catalog', url: device.catalog_image_url, position: 0 })
  return photos.filter((photo, index) => photos.findIndex(other => other.url === photo.url) === index)
}

/** Link that opens WhatsApp with the question already written. The visitor decides whether to send it. */
export function buildDeviceWhatsappUrl(device: PublicStockItem, phone: string): string {
  const specs = device.category === 'other'
    ? getCustomSpecRows(device).slice(0, 4).map(spec => `${spec.label}: ${spec.value}`)
    : getIdentitySpecs(device)
  const price = getEffectivePrice(device)
  const message = `Hola, estoy interesado en este dispositivo de KevPhonesGC:\n\n${getDeviceTitle(device)}\n${specs.map(spec => `${spec}\n`).join('')}Precio: ${price ? `${price} €` : 'No disponible'}\n\n¿Sigue disponible?`
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
}
