import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PublicHeader } from '@/components/public/PublicHeader'
import { PublicFooter } from '@/components/public/footer/PublicFooter'
import { PublicDeviceActions, PublicDeviceDetail } from '@/components/public/stock/PublicDeviceDetail'
import { getPublicDeviceData } from '@/components/public/stock/get-public-stock'
import { getDeviceTitle } from '@/lib/catalog/public-device'
import { buildProductJsonLd, getDevicePage } from '@/lib/seo/device-seo'
import { buildBreadcrumbJsonLd, buildPublicMetadata, PUBLIC_PAGES, serializeJsonLd } from '@/lib/seo/public-seo'

// Read in every visit: a sold, reserved or hidden device disappears at once.
export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: PageProps<'/stock/producto/[id]'>): Promise<Metadata> {
  const data = await getPublicDeviceData((await params).id)
  if (!data) notFound()
  return buildPublicMetadata(getDevicePage(data.device))
}

export default async function DevicePage({ params }: PageProps<'/stock/producto/[id]'>) {
  const data = await getPublicDeviceData((await params).id)
  if (!data) notFound()

  const { device, ...contact } = data
  const productJsonLd = buildProductJsonLd(device)
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: 'Inicio', path: PUBLIC_PAGES.home.path },
    { name: 'Stock', path: PUBLIC_PAGES.stock.path },
    { name: getDeviceTitle(device), path: getDevicePage(device).path },
  ])

  return (
    <div className="kevphones-device-page flex flex-col min-h-screen bg-black">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd) }} />
      {productJsonLd && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(productJsonLd) }} />
      )}
      <PublicHeader />
      <main className="flex-1 w-full bg-[#050506]">
        <nav aria-label="Navegación de vuelta" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Link
            href="/stock"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm text-zinc-400 hover:text-white transition-colors"
          >
            <svg aria-hidden="true" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Ver todo el catálogo
          </Link>
        </nav>
        <article className="kevphones-device-detail kevphones-device-detail--page" aria-labelledby="device-title">
          <PublicDeviceDetail device={device} variant="page" titleId="device-title" />
          <PublicDeviceActions device={device} whatsappPhone={contact.whatsappPhone} contactEnabled={contact.contactEnabled} />
        </article>
      </main>
      <PublicFooter {...contact} />
    </div>
  )
}
