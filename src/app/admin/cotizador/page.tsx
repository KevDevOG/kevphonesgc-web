import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { QuoteBasePricesAdmin } from '@/components/admin/quote/QuoteBasePricesAdmin'
import { QuoteGlobalAdjustmentsAdmin } from '@/components/admin/quote/QuoteGlobalAdjustmentsAdmin'
import { AdminPageShell } from '@/components/admin/layout/AdminPageShell'
import { AdminPageHeader } from '@/components/admin/layout/AdminPageHeader'
import { fetchAllRows } from '@/lib/supabase/fetch-all-rows'
import { completeOrNull, loadActiveModels, loadActiveVariants } from '@/lib/catalog/load-catalog'
import { CatalogUnavailable } from '@/components/admin/layout/CatalogUnavailable'
import { getCanaryDay } from '@/lib/devices/reservation'
import { getPriceKey, type SavedPrice } from '@/lib/quotes/base-price-review'

type BasePrice = { id: string; model_id: string; storage: string; max_price: number; active: boolean; updated_at: string; reviewed_at: string | null }
type Demand = { model_id: string; storage: string; quotes: number }
type GlobalRule = { id: string; rule_type: string; rule_key: string; min_delta: number; max_delta: number; active: boolean; sort_order: number }

export const metadata = {
  title: 'Cotizador - KevPhonesGC Admin'
}

export default async function QuoteAdminPage() {
  const supabase = await createClient()
  
  const { data: user } = await supabase.auth.getUser()
  if (!user.user || user.user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    redirect('/admin/login')
  }

  const [catalog, { data: demand, error: demandError }] = await Promise.all([completeOrNull(Promise.all([
    loadActiveModels(supabase, { category: 'iphone' }),
    loadActiveVariants(supabase, { category: 'iphone', types: ['storage'] }),
    fetchAllRows<BasePrice>('iphone_quote_base_prices', () =>
      supabase
        .from('iphone_quote_base_prices')
        .select('id, model_id, storage, max_price, active, updated_at, reviewed_at', { count: 'exact' })
    ),
    // Global rules
    fetchAllRows<GlobalRule>('iphone_quote_adjustments', () =>
      supabase
        .from('iphone_quote_adjustments')
        .select('id, rule_type, rule_key, min_delta, max_delta, active, sort_order', { count: 'exact' })
        .is('model_id', null),
      ['rule_type', 'sort_order']
    )
  ])), supabase.rpc('get_quote_demand')])
  if (!catalog) return <CatalogUnavailable title="Cotizador" retryHref="/admin/cotizador" />
  const [models, variants, basePrices, globalRules] = catalog

  const savedPrices: Record<string, SavedPrice> = Object.fromEntries(basePrices.map(price => [getPriceKey(price.model_id, price.storage), {
    max_price: price.max_price,
    active: price.active,
    version: price.updated_at,
    reviewedOn: price.reviewed_at && getCanaryDay(new Date(price.reviewed_at))
  }]))

  // Prices can be managed without the demand, but a failed read must not look like "no quotes"
  if (demandError) console.error('[cotizador] get_quote_demand failed:', { code: demandError.code, message: demandError.message })
  const quotesByKey: Record<string, number> | null = demandError
    ? null
    : Object.fromEntries((demand as Demand[]).map(row => [getPriceKey(row.model_id, row.storage), row.quotes]))

  return (
    <AdminPageShell>
      <div className="flex flex-col gap-8 w-full max-w-6xl mx-auto pb-12">
        <AdminPageHeader 
          title="Cotizador" 
          subtitle="Configura los precios base y ajustes de valoración de iPhone." 
        />
        <p className="text-[14px] text-zinc-500 font-medium -mt-4">
          Los cambios afectan a nuevas valoraciones.
        </p>
        
        <QuoteBasePricesAdmin 
          models={models}
          variants={variants}
          prices={savedPrices}
          demand={quotesByKey}
          today={getCanaryDay()}
        />
        
        <QuoteGlobalAdjustmentsAdmin 
          rules={globalRules}
        />
      </div>
    </AdminPageShell>
  )
}
