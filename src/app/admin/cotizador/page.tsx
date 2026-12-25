import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { QuoteBasePricesAdmin } from '@/components/admin/quote/QuoteBasePricesAdmin'
import { QuoteGlobalAdjustmentsAdmin } from '@/components/admin/quote/QuoteGlobalAdjustmentsAdmin'
import { AdminPageShell } from '@/components/admin/layout/AdminPageShell'
import { AdminPageHeader } from '@/components/admin/layout/AdminPageHeader'
import { fetchAllRows } from '@/lib/supabase/fetch-all-rows'
import { completeOrNull, loadActiveModels, loadActiveVariants } from '@/lib/catalog/load-catalog'
import { CatalogUnavailable } from '@/components/admin/layout/CatalogUnavailable'

type BasePrice = { id: string; model_id: string; storage: string; min_price: number; max_price: number; active: boolean }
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

  const catalog = await completeOrNull(Promise.all([
    loadActiveModels(supabase, { category: 'iphone' }),
    loadActiveVariants(supabase, { category: 'iphone', types: ['storage'] }),
    fetchAllRows<BasePrice>('iphone_quote_base_prices', () =>
      supabase
        .from('iphone_quote_base_prices')
        .select('id, model_id, storage, min_price, max_price, active', { count: 'exact' })
    ),
    // Global rules
    fetchAllRows<GlobalRule>('iphone_quote_adjustments', () =>
      supabase
        .from('iphone_quote_adjustments')
        .select('id, rule_type, rule_key, min_delta, max_delta, active, sort_order', { count: 'exact' })
        .is('model_id', null),
      ['rule_type', 'sort_order']
    )
  ]))
  if (!catalog) return <CatalogUnavailable title="Cotizador" retryHref="/admin/cotizador" />
  const [models, variants, basePrices, globalRules] = catalog

  // Sort base prices by model sort_order then variant sort_order
  const sortedBasePrices = basePrices.sort((a, b) => {
    const modelA = models.find(m => m.id === a.model_id)?.sort_order || 99
    const modelB = models.find(m => m.id === b.model_id)?.sort_order || 99
    
    if (modelA !== modelB) return modelA - modelB

    const variantA = variants.find(v => v.model_id === a.model_id && v.value === a.storage)?.sort_order || 99
    const variantB = variants.find(v => v.model_id === b.model_id && v.value === b.storage)?.sort_order || 99

    return variantA - variantB
  })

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
          basePrices={sortedBasePrices}
        />
        
        <QuoteGlobalAdjustmentsAdmin 
          rules={globalRules}
        />
      </div>
    </AdminPageShell>
  )
}
