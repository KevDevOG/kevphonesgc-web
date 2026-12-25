import {
  formatPrice,
  getActiveWarrantyExpiry,
  getConditionLabel,
  getDevicePath,
  getDevicePhotos,
  getDeviceTitle,
  getEffectivePrice,
  getIdentitySpecs,
  type PublicStockItem,
} from '@/lib/catalog/public-device'
import { ORGANIZATION_ID, SITE_URL, type PublicPage } from '@/lib/seo/public-seo'

/** Widths and quality accepted by the image optimizer (its defaults: see next.config.ts). */
const PREVIEW_WIDTH = 1200
const PREVIEW_QUALITY = 75

/**
 * Resized copy of a public photo. The originals weigh several MB, too much for a link preview, and
 * keep the metadata of the camera, which the copy does not have.
 */
function getPreviewUrl(photoUrl: string): string {
  return `${SITE_URL}/_next/image?url=${encodeURIComponent(photoUrl)}&w=${PREVIEW_WIDTH}&q=${PREVIEW_QUALITY}`
}

function getFullName(device: PublicStockItem): string {
  return [getDeviceTitle(device), ...getIdentitySpecs(device)].join(' ')
}

function getDescription(device: PublicStockItem): string {
  const price = formatPrice(getEffectivePrice(device))
  const condition = getConditionLabel(device.condition)
  const facts = [
    condition,
    device.supports_battery_health && device.battery_health !== null ? `Batería al ${device.battery_health}%` : null,
    getActiveWarrantyExpiry(device.warranty_until) ? 'Con garantía' : null,
  ].filter(Boolean)
  return [
    `${getFullName(device)}${price ? ` por ${price}` : ''}.`,
    ...facts.map(fact => `${fact}.`),
    'Entrega en mano en Gran Canaria.',
  ].join(' ')
}

/** Title, description and previews of the page of a device, always with its current data. */
export function getDevicePage(device: PublicStockItem): PublicPage {
  const name = getFullName(device)
  const price = formatPrice(getEffectivePrice(device))
  const [photo] = getDevicePhotos(device)
  return {
    path: getDevicePath(device.id),
    // Without the price: search engines keep the title for days.
    title: `${name} en Gran Canaria`,
    description: getDescription(device),
    social: {
      title: price ? `${name} · ${price}` : name,
      image: photo ? getPreviewUrl(photo.url) : null,
    },
  }
}

/**
 * Product with its offer, or null without a price: an offer needs one, and it is not made up.
 * Only stored data: no GTIN, ratings, warranty or shipping.
 */
export function buildProductJsonLd(device: PublicStockItem) {
  const price = getEffectivePrice(device)
  if (!price) return null
  const url = `${SITE_URL}${getDevicePath(device.id)}`
  const photos = getDevicePhotos(device)
  const known = getConditionLabel(device.condition) !== undefined

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${url}#product`,
    name: getFullName(device),
    description: getDescription(device),
    url,
    ...(photos.length > 0 ? { image: photos.map(photo => getPreviewUrl(photo.url)) } : {}),
    ...(device.brand ? { brand: { '@type': 'Brand', name: device.brand } } : {}),
    ...(device.color ? { color: device.color } : {}),
    offers: {
      '@type': 'Offer',
      url,
      price: price.toFixed(2),
      priceCurrency: 'EUR',
      availability: 'https://schema.org/InStock',
      ...(known ? { itemCondition: `https://schema.org/${device.condition === 'sealed' ? 'NewCondition' : 'UsedCondition'}` } : {}),
      seller: { '@id': ORGANIZATION_ID },
    },
  }
}
