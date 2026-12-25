import { createClient } from '@/lib/supabase/server'
import { completeOrNull, loadActiveModels, loadActiveVariants } from '@/lib/catalog/load-catalog'
import { SellDeviceForm } from '@/components/public/sell/SellDeviceForm'
import { PublicHeader } from '@/components/public/PublicHeader'
import type { Metadata } from 'next'
import { buildPublicMetadata, PUBLIC_PAGES } from '@/lib/seo/public-seo'
import Link from 'next/link'

export const metadata: Metadata = buildPublicMetadata(PUBLIC_PAGES.sell)

export const dynamic = 'force-dynamic'

export default async function VenderPage() {
  const supabase = await createClient()

  const catalog = await completeOrNull(Promise.all([
    loadActiveModels(supabase, { category: 'iphone' }),
    loadActiveVariants(supabase, { category: 'iphone', types: ['storage', 'color'] })
  ]))

  if (!catalog) {
    return (
      <div className="kevphones-sell-page flex flex-col min-h-screen bg-[#050506]">
        <PublicHeader />
        <main className="kevphones-sell-page__main flex-1 px-4 flex items-center justify-center">
          <div role="alert" className="text-center max-w-md py-8">
            <h1 className="text-xl text-white font-medium mb-4">Formulario no disponible</h1>
            <p className="text-zinc-400 mb-8">
              No hemos podido cargar la lista de modelos. Inténtalo de nuevo en unos instantes.
            </p>
            {/* Full page load on purpose: it repeats every read. */}
            <a
              href="/vender"
              className="inline-block bg-purple-600 hover:bg-purple-700 text-white font-medium py-3 px-6 rounded-xl transition-colors"
            >
              Reintentar
            </a>
          </div>
        </main>
      </div>
    )
  }

  // Only what the form uses travels to the browser.
  const [models, variants] = catalog
  const formModels = models.map(({ id, name, supports_battery_health, supports_cycles }) =>
    ({ id, name, supports_battery_health, supports_cycles }))
  const formVariants = variants.map(({ model_id, variant_type, value }) => ({ model_id, variant_type, value }))

  return (
    <div className="kevphones-sell-page flex flex-col min-h-screen bg-[#050506]">
      <PublicHeader />
      <main className="kevphones-sell-page__main flex-1">
        <SellDeviceForm 
          models={formModels}
          variants={formVariants}
        />
        <aside className="max-w-2xl mx-auto px-4 py-8 text-center text-sm text-zinc-400 space-y-2">
          <p>
            Solicitud de venta de iPhone en Gran Canaria. El envío de la solicitud no garantiza la compra inmediata ni un precio definitivo; cada propuesta se confirma tras la revisión física del dispositivo.
          </p>
          <p>
            ¿Prefieres estimar el precio primero? Puedes usar nuestro{' '}
            <Link href="/cotizar" className="text-purple-400 hover:underline">
              cotizador de iPhone
            </Link>
            , o ver los{' '}
            <Link href="/stock/iphone" className="text-purple-400 hover:underline">
              iPhone disponibles
            </Link>
            {' '}si buscas otro.
          </p>
        </aside>
      </main>
    </div>
  )
}
