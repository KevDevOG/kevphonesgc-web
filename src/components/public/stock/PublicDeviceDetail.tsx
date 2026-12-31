'use client'

import { useEffect, useRef, useState, type SyntheticEvent } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import {
  buildDeviceWhatsappUrl,
  formatPrice,
  getActiveWarrantyExpiry,
  getConditionLabel,
  getDevicePhotos,
  getDeviceTitle,
  getEffectivePrice,
  getIdentitySpecs,
  getProductTypeLabel,
  getTechnicalSpecs,
  type PublicStockItem,
} from '@/lib/catalog/public-device'
import { trackProductView, trackWhatsappClick } from '@/lib/analytics/events'
import { ShareDeviceButton } from './ShareDeviceButton'

interface PublicDeviceDetailProps {
  device: PublicStockItem
  /** `modal`: over the catalogue. `page`: the page of the device, with its own h1 and resized photos. */
  variant: 'modal' | 'page'
  titleId: string
  onTradeIn?: () => void
}

/** Photos and data of a device, the same over the catalogue and on its own page. */
export function PublicDeviceDetail({ device, variant, titleId, onTradeIn }: PublicDeviceDetailProps) {
  const isPage = variant === 'page'
  const Title = isPage ? 'h1' : 'h2'
  const warrantyExpiry = getActiveWarrantyExpiry(device.warranty_until)
  const displayTitle = getDeviceTitle(device)
  const productTypeLabel = getProductTypeLabel(device)
  const identitySpecs = getIdentitySpecs(device).join(' · ')
  const technicalSpecs = getTechnicalSpecs(device)
  const photos = getDevicePhotos(device)
  const [photoIndex, setPhotoIndex] = useState(0)
  const mainPhoto = photos[photoIndex] ?? photos[0]

  // The browser keeps the previous photo until the new one has loaded: only then does it fade in.
  const photoChangedRef = useRef(false)
  const selectPhoto = (index: number) => {
    photoChangedRef.current = index !== photoIndex
    setPhotoIndex(index)
  }
  const handlePhotoLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    if (!photoChangedRef.current) return
    photoChangedRef.current = false
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    event.currentTarget.animate(
      [{ opacity: 0.2, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }],
      { duration: 350, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
    )
  }

  const accessories = [
    { label: 'Caja', included: device.has_box },
    { label: 'Cable', included: device.has_cable },
    { label: 'Factura', included: device.has_invoice }
  ]
  const included = accessories.filter(item => item.included).map(item => item.label)
  const notIncluded = accessories.filter(item => !item.included).map(item => item.label)

  const trackedRef = useRef(false)
  useEffect(() => {
    if (trackedRef.current) return
    trackedRef.current = true
    trackProductView({ model: displayTitle || 'Desconocido', category: device.category })
  }, [displayTitle, device.category])

  return (
    <div className="kevphones-device-detail__layout">
      <section className="kevphones-device-detail__gallery" aria-label={`Fotos de ${displayTitle}`}>
        <div className="kevphones-device-detail__stage">
          {mainPhoto ? (
            isPage ? (
              <Image src={mainPhoto.url} alt={`${displayTitle} foto`} fill preload sizes="(min-width: 768px) 400px, 75vw" onLoad={handlePhotoLoad} />
            ) : (
              <img decoding="async" src={mainPhoto.url} alt={`${displayTitle} foto`} onLoad={handlePhotoLoad} />
            )
          ) : (
            <div className="kevphones-device-detail__fallback">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="6" y="2" width="12" height="20" rx="2" />
                <path strokeLinecap="round" d="M11 18h2" />
              </svg>
              <span>Sin imagen</span>
            </div>
          )}
        </div>
        {photos.length > 1 && (
          <div className="kevphones-device-detail__thumbnails" role="group" aria-label="Seleccionar foto">
            {photos.map((photo, idx) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => selectPhoto(idx)}
                aria-label={`Ver foto ${idx + 1} de ${photos.length}`}
                aria-pressed={idx === photoIndex}
              >
                {isPage ? (
                  <Image src={photo.url} alt="" width={56} height={56} />
                ) : (
                  <img loading="lazy" decoding="async" src={photo.url} alt="" />
                )}
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="kevphones-device-detail__info">
        {productTypeLabel && <p className="kevphones-device-detail__type">{productTypeLabel}</p>}
        <Title id={titleId}>{displayTitle}</Title>
        {identitySpecs && <p className="kevphones-device-detail__identity">{identitySpecs}</p>}

        <div className="kevphones-device-detail__price">
          <span><span className="sr-only">Precio actual: </span>{formatPrice(getEffectivePrice(device)) || '-'}</span>
          {device.discount_price ? <del><span className="sr-only">Precio habitual: </span>{formatPrice(device.listing_price)}</del> : null}
        </div>

        <dl className="kevphones-device-detail__key-info">
          <div>
            <dt>Estado</dt>
            <dd>{getConditionLabel(device.condition) || device.condition}</dd>
          </div>
          {device.supports_battery_health && device.battery_health !== null && (
            <div><dt>Salud de batería</dt><dd>{device.battery_health}%</dd></div>
          )}
          {device.condition !== 'sealed' && warrantyExpiry && <div><dt>Garantía</dt><dd>Con garantía</dd></div>}
          {warrantyExpiry && (
            <div><dt>Garantía oficial hasta</dt><dd>{warrantyExpiry.toLocaleDateString('es-ES')}</dd></div>
          )}
          {isPage && <div><dt>Entrega</dt><dd>En mano en Gran Canaria</dd></div>}
        </dl>

        <Link
          href={`/cotizar?mode=trade_in&target=${device.id}`}
          className="kevphones-device-detail__trade-in"
          onClick={onTradeIn}
        >
          Entregar mi móvil como parte de pago
        </Link>

        <ShareDeviceButton deviceId={device.id} title={[displayTitle, ...getIdentitySpecs(device)].join(' ')} />

        {technicalSpecs.length > 0 && (
          <details className="kevphones-device-detail__disclosure">
            <summary>Especificaciones técnicas</summary>
            <dl className="kevphones-device-detail__rows">
              {technicalSpecs.map((spec, idx) => (
                <div key={idx}><dt>{spec.label}</dt><dd>{spec.value}</dd></div>
              ))}
            </dl>
          </details>
        )}

        <details className="kevphones-device-detail__disclosure" open>
          <summary>Accesorios y comprobaciones</summary>
          <dl className="kevphones-device-detail__rows">
            {included.length > 0 && <div><dt>Incluye</dt><dd>{included.join(', ')}</dd></div>}
            {notIncluded.length > 0 && <div><dt>No incluye</dt><dd>{notIncluded.join(', ')}</dd></div>}
            <div><dt>Piezas originales</dt><dd>{device.original_parts ? 'Sí' : 'No'}</dd></div>
            <div><dt>Funcionamiento completo</dt><dd>{device.fully_functional ? 'Sí' : 'No'}</dd></div>
          </dl>
        </details>
      </div>
    </div>
  )
}

interface PublicDeviceActionsProps {
  device: PublicStockItem
  whatsappPhone: string | null
  contactEnabled: boolean
}

/** Price and WhatsApp, always visible at the bottom. */
export function PublicDeviceActions({ device, whatsappPhone, contactEnabled }: PublicDeviceActionsProps) {
  return (
    <footer className="kevphones-device-detail__actions">
      <div className="kevphones-device-detail__action-price">
        <span>Precio</span>
        <strong>{formatPrice(getEffectivePrice(device)) || '-'}</strong>
      </div>
      {contactEnabled && whatsappPhone ? (
        <a
          href={buildDeviceWhatsappUrl(device, whatsappPhone)}
          onClick={() => trackWhatsappClick('product')}
          target="_blank"
          rel="noopener noreferrer"
          className="kevphones-device-detail__contact"
        >
          Preguntar por WhatsApp
        </a>
      ) : (
        <button type="button" disabled className="kevphones-device-detail__contact">
          Contacto temporalmente no disponible
        </button>
      )}
    </footer>
  )
}
