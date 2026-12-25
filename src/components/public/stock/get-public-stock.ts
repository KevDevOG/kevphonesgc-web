import { cache } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { completeOrNull, loadCatalogImages, type CatalogImage } from '@/lib/catalog/load-catalog'
import { isDeviceId, type PublicStockItem } from '@/lib/catalog/public-device'
import { IncompleteReadError } from '@/lib/supabase/fetch-all-rows'

export type PublicContact = {
  whatsappPhone: string | null
  contactEnabled: boolean
  instagramUrl: string | null
  tiktokUrl: string | null
  wallapopUrl: string | null
}

export type PublicStockData = PublicContact & {
  devices: PublicStockItem[]
}

const DEVICE_COLUMNS = `
  device_id,
  model_id,
  storage,
  color,
  size,
  connectivity,
  chip,
  memory,
  case_type,
  case_material,
  battery_health,
  battery_cycles,
  condition,
  has_box,
  has_cable,
  has_invoice,
  original_parts,
  fully_functional,
  warranty_until,
  listing_price,
  discount_price,
  created_at,
  model_name,
  brand,
  category,
  supports_battery_health,
  supports_cycles,
  custom_product_type,
  custom_specs
`

type DeviceRow = Omit<PublicStockItem, 'id' | 'catalog_image_url' | 'real_images'> & { device_id: string }
type DeviceImageRow = { id: string; device_id: string; storage_path: string; position: number }

/** Contact and profiles. When they cannot be read, the contact is shown as not available. */
async function loadContact(supabase: SupabaseClient): Promise<PublicContact> {
  let whatsappPhone: string | null = null
  let contactEnabled = false
  let wallapopUrl: string | null = null
  let instagramUrl: string | null = null
  let tiktokUrl: string | null = null

  try {
    const { data: settingsData, error: settingsError } = await supabase
      .from('business_settings')
      .select('whatsapp_phone, contact_enabled, wallapop_url, instagram_url, tiktok_url')
      .eq('singleton', true)
      .maybeSingle()

    if (!settingsError && settingsData) {
      contactEnabled = settingsData.contact_enabled === true
      whatsappPhone = settingsData.whatsapp_phone || null
      wallapopUrl = settingsData.wallapop_url?.trim() || null
      instagramUrl = settingsData.instagram_url?.trim() || null
      tiktokUrl = settingsData.tiktok_url?.trim() || null
    }
  } catch (err) {
    console.error('Error fetching business settings:', err)
  }

  return { whatsappPhone, contactEnabled, instagramUrl, tiktokUrl, wallapopUrl }
}

const DEFAULT_COLOR = '__default__'

function toPublicStockItem(
  supabase: SupabaseClient,
  { device_id, ...device }: DeviceRow,
  imageRows: DeviceImageRow[],
  catalogImagePath: string | null
): PublicStockItem {
  const publicUrl = (bucket: string, path: string) => supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl
  return {
    id: device_id,
    ...device,
    catalog_image_url: catalogImagePath ? publicUrl('model-images', catalogImagePath) : null,
    real_images: imageRows.map(({ id, storage_path, position }) => ({ id, url: publicUrl('device-images', storage_path), position })),
  }
}

/** Reference photo of the model: the one of its color or, failing that, the general one. */
function findCatalogImagePath(images: Pick<CatalogImage, 'color' | 'storage_path'>[], color: string | null): string | null {
  const image = (color ? images.find(image => image.color === color) : undefined)
    ?? images.find(image => image.color === DEFAULT_COLOR)
  return image?.storage_path ?? null
}

export async function getPublicStockData(): Promise<PublicStockData> {
  const supabase = await createClient()

  // Fetch business settings, public stock and catalog images in parallel
  const [contact, devicesResult, catalogImagesResult] = await Promise.all([
    loadContact(supabase),
    supabase
      .from('public_stock')
      .select<string, DeviceRow>(DEVICE_COLUMNS)
      .order('created_at', { ascending: false }),
    // Without them the stock is still shown, with the photos of each unit.
    completeOrNull(loadCatalogImages(supabase))
  ])

  const rows = devicesResult.data ?? []

  // Fetch real device images
  const imagesByDevice = new Map<string, DeviceImageRow[]>()
  if (rows.length > 0) {
    const { data } = await supabase
      .from('public_device_images')
      .select<string, DeviceImageRow>('id, device_id, storage_path, position')
      .in('device_id', rows.map(row => row.device_id))
      .order('position', { ascending: true })

    for (const image of data ?? []) {
      imagesByDevice.set(image.device_id, [...(imagesByDevice.get(image.device_id) ?? []), image])
    }
  }

  const catalogImagesByModel = new Map<string, CatalogImage[]>()
  for (const image of catalogImagesResult ?? []) {
    catalogImagesByModel.set(image.model_id, [...(catalogImagesByModel.get(image.model_id) ?? []), image])
  }

  const publicStock = rows.map(row => toPublicStockItem(
    supabase,
    row,
    imagesByDevice.get(row.device_id) ?? [],
    findCatalogImagePath(catalogImagesByModel.get(row.model_id) ?? [], row.color)
  ))

  // Sort by Category Order, then newest
  const categoryOrder: Record<string, number> = {
    iphone: 1,
    apple_watch: 2,
    airpods: 3,
    ipad: 4,
    ps5: 5,
    nintendo_switch: 6,
    other: 7
  }

  publicStock.sort((a, b) => {
    const catA = categoryOrder[a.category] || 99
    const catB = categoryOrder[b.category] || 99
    if (catA !== catB) {
      return catA - catB
    }
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  })

  return { devices: publicStock, ...contact }
}

export type PublicDeviceData = PublicContact & { device: PublicStockItem }

/**
 * One device of the public stock, or null when it is not published and available. The view does not
 * say why: sold, reserved, hidden, deleted and nonexistent devices give the same answer.
 *
 * Throws when it cannot be read, so that a failure is never mistaken for a missing device. It is
 * read again in every visit, once for both the metadata and the page.
 */
export const getPublicDeviceData = cache(async (id: string): Promise<PublicDeviceData | null> => {
  if (!isDeviceId(id)) return null
  const supabase = await createClient()

  const [contact, deviceResult, imagesResult] = await Promise.all([
    loadContact(supabase),
    supabase
      .from('public_stock')
      .select<string, DeviceRow>(DEVICE_COLUMNS)
      .eq('device_id', id)
      .maybeSingle(),
    supabase
      .from('public_device_images')
      .select<string, DeviceImageRow>('id, device_id, storage_path, position')
      .eq('device_id', id)
      .order('position', { ascending: true })
  ])

  if (deviceResult.error) throw new IncompleteReadError('public_stock', 'query failed', deviceResult.error)
  const row = deviceResult.data
  if (!row) return null

  const catalogImagesResult = await supabase
    .from('device_model_catalog_images')
    .select<string, Pick<CatalogImage, 'color' | 'storage_path'>>('color, storage_path')
    .eq('model_id', row.model_id)

  // As in the catalogue, the device is still shown without the photos that cannot be read.
  if (imagesResult.error) console.error('[device] Photos not read:', imagesResult.error)
  if (catalogImagesResult.error) console.error('[device] Catalogue photo not read:', catalogImagesResult.error)

  const device = toPublicStockItem(
    supabase,
    row,
    imagesResult.data ?? [],
    findCatalogImagePath(catalogImagesResult.data ?? [], row.color)
  )
  return { device, ...contact }
})

/** Ids of the devices with a public page. Throws instead of returning part of them. */
export async function getPublicDeviceIds(): Promise<string[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('public_stock')
    .select<string, Pick<DeviceRow, 'device_id'>>('device_id')
    .order('device_id')
  if (error || !data) throw new IncompleteReadError('public_stock', 'query failed', error)
  return data.map(row => row.device_id)
}
