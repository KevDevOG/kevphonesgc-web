import { createClient } from '@/lib/supabase/server'
import { QuickIphoneEntry } from '@/components/admin/stock/QuickIphoneEntry'
import { redirect } from 'next/navigation'
import { AdminPageShell } from '@/components/admin/layout/AdminPageShell'
import { completeOrNull, loadActiveModels, loadActiveVariants, loadCatalogImages } from '@/lib/catalog/load-catalog'
import { CatalogUnavailable } from '@/components/admin/layout/CatalogUnavailable'
import { CatalogImagesNotice } from '@/components/admin/layout/CatalogImagesNotice'

export const metadata = {
  title: 'Entrada rápida de iPhone - KevPhonesGC Admin'
}

export default async function QuickIphoneEntryPage() {
  const supabase = await createClient()

  const { data: user } = await supabase.auth.getUser()
  if (!user.user || user.user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    redirect('/admin/login')
  }

  // The images are only a sample inside the form: without them it still works, with a notice.
  const [catalog, catalogImages] = await Promise.all([
    completeOrNull(Promise.all([
      loadActiveModels(supabase, { category: 'iphone' }),
      loadActiveVariants(supabase, { category: 'iphone' })
    ])),
    completeOrNull(loadCatalogImages(supabase, { category: 'iphone' }))
  ])
  if (!catalog) return <CatalogUnavailable title="Entrada rápida de iPhone" retryHref="/admin/stock/rapido" />
  const [models, variants] = catalog

  const { data: clients } = await supabase
    .from('clients')
    .select('id, name, phone, location')
    .order('name', { ascending: true })

  return (
    <AdminPageShell>
      <div className="flex flex-col gap-6 lg:gap-8 w-full max-w-6xl mx-auto">
        <header className="flex flex-col gap-2">
          <a href="/admin/stock" className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-400 hover:text-white transition-colors w-fit mb-2">
            <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            Volver a Stock
          </a>
          <h1 className="text-3xl lg:text-4xl font-extrabold text-white tracking-tight leading-none">
            Entrada rápida de iPhone
          </h1>
          <p className="text-sm text-zinc-400">
            Describe el iPhone y revisa los datos antes de guardarlo.
          </p>
        </header>
        {!catalogImages && <CatalogImagesNotice />}
        <QuickIphoneEntry
          models={models}
          variants={variants}
          compatibilities={[]}
          catalogImages={catalogImages ?? []}
          clients={clients || []}
        />
      </div>
    </AdminPageShell>
  )
}
