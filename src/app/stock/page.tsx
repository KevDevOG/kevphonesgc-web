import type { Metadata } from 'next'
import { buildPublicMetadata, PUBLIC_PAGES } from '@/lib/seo/public-seo'
import Link from 'next/link'
import { PublicHeader } from '@/components/public/PublicHeader'
import { PublicFooter } from '@/components/public/footer/PublicFooter'
import { PublicStockSection } from '@/components/public/stock/PublicStockSection'
import { WantedDeviceRequest } from '@/components/public/stock/WantedDeviceRequest'
import { getPublicStockData } from '@/components/public/stock/get-public-stock'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = buildPublicMetadata(PUBLIC_PAGES.stock)

export default async function StockPage() {
  const {
    devices,
    whatsappPhone,
    contactEnabled,
    instagramUrl,
    tiktokUrl,
    wallapopUrl,
  } = await getPublicStockData()

  return (
    <div className="kevphones-stock-page flex flex-col min-h-screen bg-black">
      <PublicHeader />
      <main className="flex-1 w-full bg-[#050506]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 md:pt-12">
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-3">
            Móviles y tecnología disponibles en Gran Canaria
          </h1>
          <p className="text-base sm:text-lg text-zinc-400 max-w-2xl">
            Precio y estado de cada dispositivo. Trato directo y entrega en mano.
          </p>
          <Link
            href="/stock/iphone"
            className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-purple-400 hover:text-purple-300 transition-colors"
          >
            Ver solo iPhone disponibles
            <svg aria-hidden="true" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </Link>
        </div>

        <PublicStockSection 
          devices={devices}
          whatsappPhone={whatsappPhone}
          contactEnabled={contactEnabled}
        />
        <WantedDeviceRequest source="stock" />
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

