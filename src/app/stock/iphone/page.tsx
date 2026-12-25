import type { Metadata } from 'next'
import { buildBreadcrumbJsonLd, buildPublicMetadata, PUBLIC_PAGES, serializeJsonLd } from '@/lib/seo/public-seo'
import Link from 'next/link'
import { PublicHeader } from '@/components/public/PublicHeader'
import { PublicFooter } from '@/components/public/footer/PublicFooter'
import { PublicStockSection } from '@/components/public/stock/PublicStockSection'
import { WantedDeviceRequest } from '@/components/public/stock/WantedDeviceRequest'
import { getPublicStockData } from '@/components/public/stock/get-public-stock'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = buildPublicMetadata(PUBLIC_PAGES.stockIphone)

const breadcrumbJsonLd = buildBreadcrumbJsonLd([
  { name: 'Inicio', path: PUBLIC_PAGES.home.path },
  { name: 'Stock', path: PUBLIC_PAGES.stock.path },
  { name: 'iPhone', path: PUBLIC_PAGES.stockIphone.path },
])

export default async function StockIPhonePage() {
  const {
    devices,
    whatsappPhone,
    contactEnabled,
    instagramUrl,
    tiktokUrl,
    wallapopUrl,
  } = await getPublicStockData()

  const iphoneDevices = devices.filter(device => device.category === 'iphone')

  return (
    <div className="kevphones-stock-page flex flex-col min-h-screen bg-black">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd) }} />
      <PublicHeader />
      <main className="flex-1 w-full bg-[#050506]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 md:pt-12">
          <nav aria-label="Navegación de vuelta" className="mb-4">
            <Link 
              href="/stock" 
              className="inline-flex items-center text-sm text-zinc-400 hover:text-white transition-colors"
            >
              <svg aria-hidden="true" className="w-4 h-4 mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              Ver todo el stock disponible
            </Link>
          </nav>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-3">
            iPhone disponibles en Gran Canaria
          </h1>
          <p className="text-base sm:text-lg text-zinc-400 max-w-2xl">
            Compara precio, batería y estado de cada iPhone. Puedes entregar el tuyo como parte de pago.
          </p>
          <Link
            href="/cotizar"
            className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-purple-400 hover:text-purple-300 transition-colors"
          >
            Valorar mi iPhone
            <svg aria-hidden="true" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </Link>
        </div>

        <PublicStockSection 
          devices={iphoneDevices}
          whatsappPhone={whatsappPhone}
          contactEnabled={contactEnabled}
          lockedCategory="iphone"
        />
        <WantedDeviceRequest source="iphone_stock" category="iphone" />
      </main>
      <PublicFooter 
        whatsappPhone={whatsappPhone}
        contactEnabled={contactEnabled}
        instagramUrl={instagramUrl}
        tiktokUrl={tiktokUrl}
        wallapopUrl={wallapopUrl}
      />
    </div>
  )
}

