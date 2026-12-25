import Link from 'next/link'
import {
  formatPrice,
  getActiveWarrantyExpiry,
  getConditionLabel,
  getDevicePath,
  getDeviceTitle,
  getEffectivePrice,
  getIdentitySpecs,
  getProductTypeLabel,
  parseCustomSpecs,
  type PublicStockItem,
} from '@/lib/catalog/public-device'

interface PublicStockCardProps {
  device: PublicStockItem
  onSelect: () => void
}

function getOtherDeviceSpecsLine(device: PublicStockItem): string[] {
  const specs = parseCustomSpecs(device.custom_specs)
  const pType = device.custom_product_type || 'other'

  // Deduplication: check if custom_specs has storage or color
  const customStorageKey = Object.keys(specs).find(
    k => k.trim().toLowerCase() === 'almacenamiento' || k.trim().toLowerCase() === 'capacidad'
  )
  const customColorKey = Object.keys(specs).find(
    k => k.trim().toLowerCase() === 'color'
  )

  const storageVal = (customStorageKey ? specs[customStorageKey] : null) || device.storage || null
  const colorVal = (customColorKey ? specs[customColorKey] : null) || device.color || null

  const items: (string | null | undefined)[] = []

  if (pType === 'android_phone') {
    // RAM, storage, color
    if (specs['RAM']) items.push(specs['RAM'].includes('RAM') ? specs['RAM'] : `${specs['RAM']} RAM`)
    if (storageVal) items.push(storageVal)
    if (colorVal) items.push(colorVal)
  } else if (pType === 'laptop') {
    // Procesador, Gráfica, RAM, storage
    if (specs['Procesador']) items.push(specs['Procesador'])
    if (specs['Gráfica']) items.push(specs['Gráfica'])
    if (specs['RAM']) items.push(specs['RAM'].includes('RAM') ? specs['RAM'] : `${specs['RAM']} RAM`)
    if (storageVal) items.push(storageVal)
  } else if (pType === 'desktop_pc') {
    // Procesador, Gráfica, RAM, storage
    if (specs['Procesador']) items.push(specs['Procesador'])
    if (specs['Gráfica']) items.push(specs['Gráfica'])
    if (specs['RAM']) items.push(specs['RAM'].includes('RAM') ? specs['RAM'] : `${specs['RAM']} RAM`)
    if (storageVal) items.push(storageVal)
  } else if (pType === 'tablet') {
    // RAM, storage, color
    if (specs['RAM']) items.push(specs['RAM'].includes('RAM') ? specs['RAM'] : `${specs['RAM']} RAM`)
    if (storageVal) items.push(storageVal)
    if (colorVal) items.push(colorVal)
  } else if (pType === 'console') {
    // storage, color
    if (storageVal) items.push(storageVal)
    if (colorVal) items.push(colorVal)
  } else {
    // Custom / other type: show up to 3 useful values from custom_specs
    // including storage and color if available
    const standardKeysToIgnore = new Set([
      customStorageKey?.toLowerCase(),
      customColorKey?.toLowerCase()
    ].filter(Boolean))

    if (storageVal) items.push(storageVal)
    if (colorVal) items.push(colorVal)

    for (const [key, val] of Object.entries(specs)) {
      if (items.length >= 3) break
      if (standardKeysToIgnore.has(key.trim().toLowerCase())) continue
      const strVal = String(val).trim()
      if (strVal) {
        items.push(strVal)
      }
    }
  }

  return items.filter(Boolean).map(v => String(v).trim()) as string[]
}

export function PublicStockCard({ device, onSelect }: PublicStockCardProps) {
  const formattedPrice = formatPrice(getEffectivePrice(device))
  const formattedListingPrice = formatPrice(device.listing_price)
  const conditionLabel = getConditionLabel(device.condition)
  const isNew = device.condition === 'sealed'
  const hasWarranty = getActiveWarrantyExpiry(device.warranty_until) !== null
  const displayTitle = getDeviceTitle(device)
  const productTypeLabel = getProductTypeLabel(device)

  return (
    // A link that crawlers and new tabs can follow. A normal click still opens the detail over the catalogue.
    <Link
      href={getDevicePath(device.id)}
      prefetch={false}
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        onSelect()
      }}
      onKeyDown={event => {
        // The card was a button: the space bar keeps opening it.
        if (event.key !== ' ') return
        event.preventDefault()
        onSelect()
      }}
      className="kevphones-stock-card"
      aria-label={`Ver detalles de ${displayTitle}`}
    >
      <div className="kevphones-stock-card__image">
        {device.catalog_image_url ? (
          <img
            loading="lazy"
            decoding="async"
            src={device.catalog_image_url}
            alt={`${displayTitle} ${device.color || ''}`}
          />
        ) : device.real_images && device.real_images.length > 0 ? (
          <img
            loading="lazy"
            decoding="async"
            src={device.real_images[0].url}
            alt={`${displayTitle} ${device.color || ''}`}
          />
        ) : (
          <div className="kevphones-stock-card__fallback">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
            </svg>
            <span>Sin imagen</span>
          </div>
        )}
      </div>

      <div className="kevphones-stock-card__content">
        <h3>{displayTitle}</h3>
        <p className="kevphones-stock-card__specs">
          {productTypeLabel && (
            <><span className="kevphones-stock-card__type">{productTypeLabel}</span>{' · '}</>
          )}
          {(device.category === 'other' ? getOtherDeviceSpecsLine(device) : getIdentitySpecs(device)).join(' · ')}
        </p>

        <div className="kevphones-stock-card__facts">
          {device.supports_battery_health && device.battery_health !== null && (
            <span>Batería {device.battery_health}%</span>
          )}
          {conditionLabel && <span>{conditionLabel}</span>}
          {hasWarranty && !isNew && <span>Con garantía</span>}
        </div>

        <div className="kevphones-stock-card__price">
          {device.discount_price ? (
            <>
              <span className="kevphones-stock-card__amount">
                <span className="sr-only">Precio actual: </span>{formattedPrice || '-'}
              </span>
              <del className="kevphones-stock-card__previous">
                <span className="sr-only">Precio anterior: </span>{formattedListingPrice}
              </del>
            </>
          ) : (
            <span className="kevphones-stock-card__amount">{formattedPrice || '-'}</span>
          )}
        </div>
      </div>
    </Link>
  )
}
