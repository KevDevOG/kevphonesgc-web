import type { Metadata } from 'next'

export const SITE_URL = 'https://kevphones.es'
export const SITE_NAME = 'KevPhonesGC'

/**
 * One search intent per page, so that they do not compete with each other.
 * Titles go without the brand, which is added at the end.
 */
export const PUBLIC_PAGES = {
  home: {
    path: '/',
    title: 'Compra y vende iPhone en Gran Canaria',
    description: 'Compra y venta de iPhone en Gran Canaria. Dispositivos revisados, trato directo y entrega en mano. Consulta el stock o valora tu iPhone online.',
  },
  stock: {
    path: '/stock',
    title: 'Móviles y tecnología disponibles en Gran Canaria',
    description: 'Catálogo de móviles y tecnología disponibles en KevPhonesGC, con el precio y el estado de cada dispositivo. Entrega en mano en Gran Canaria.',
  },
  stockIphone: {
    path: '/stock/iphone',
    title: 'Comprar iPhone en Gran Canaria',
    description: 'iPhone disponibles para comprar en Gran Canaria, con precio, batería y estado de cada unidad. Puedes entregar el tuyo como parte de pago.',
  },
  sell: {
    path: '/vender',
    title: 'Vende tu iPhone en Gran Canaria',
    description: 'Vende tu iPhone a KevPhonesGC en Gran Canaria. Envía los datos y las fotos para solicitar una propuesta de compra, sujeta a revisión en mano.',
  },
  quote: {
    path: '/cotizar',
    title: 'Valora tu iPhone online en Gran Canaria',
    description: 'Calcula online cuánto vale tu iPhone según el modelo, la capacidad, la batería y el estado. Valoración orientativa, sujeta a revisión física.',
  },
} as const

export type PublicPage = {
  path: string
  title: string
  description: string
  /** Title and image of the social previews, when they are not the general ones. */
  social?: { title: string; image: string | null }
}

/** Title, description, canonical and social previews of a page, always in step with each other. */
export function buildPublicMetadata({ path, title, description, social }: PublicPage): Metadata {
  const fullTitle = `${title} | ${SITE_NAME}`
  const socialTitle = social?.title ?? fullTitle
  const image = social?.image
    ? { url: social.image, alt: title }
    : {
        url: '/opengraph-image',
        width: 1200,
        height: 630,
        alt: 'KevPhonesGC - Compra y vende iPhone en Gran Canaria',
      }

  return {
    title: { absolute: fullTitle },
    description,
    alternates: { canonical: path },
    openGraph: {
      type: 'website',
      locale: 'es_ES',
      url: `${SITE_URL}${path}`,
      siteName: SITE_NAME,
      title: socialTitle,
      description,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description,
      images: [image.url],
    },
  }
}

export const ORGANIZATION_ID = `${SITE_URL}/#organization`

/** JSON for a <script> tag: "<" is escaped so that no value can close it. */
export function serializeJsonLd(data: object): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}

/**
 * Organization with an area served, not LocalBusiness, Store or an address: there is no shop open to the public.
 */
export const siteJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': ORGANIZATION_ID,
      name: SITE_NAME,
      url: SITE_URL,
      logo: `${SITE_URL}/brand/kevphonesgc-logo.PNG`,
      description: PUBLIC_PAGES.home.description,
      areaServed: { '@type': 'AdministrativeArea', name: 'Gran Canaria' },
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      url: SITE_URL,
      name: SITE_NAME,
      publisher: { '@id': ORGANIZATION_ID },
      inLanguage: 'es',
    },
  ],
}

/** Public profiles of the same organization, or null when none is configured. */
export function buildProfilesJsonLd(urls: (string | null)[]) {
  const sameAs = urls.filter((url): url is string => !!url && url.startsWith('https://'))
  if (sameAs.length === 0) return null
  return { '@context': 'https://schema.org', '@type': 'Organization', '@id': ORGANIZATION_ID, name: SITE_NAME, sameAs }
}

export function buildBreadcrumbJsonLd(items: { name: string; path: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map(({ name, path }, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name,
      item: `${SITE_URL}${path}`,
    })),
  }
}
