import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import ModelManagement from '@/components/admin/models/ModelManagement'
import { completeOrNull, loadActiveModels, loadActiveVariants, loadCatalogImages } from '@/lib/catalog/load-catalog'
import { CatalogUnavailable } from '@/components/admin/layout/CatalogUnavailable'

export const dynamic = 'force-dynamic'

export default async function AdminModelosPage() {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    redirect('/admin/login')
  }

  // Here the images are the data being managed, so they are required too.
  const catalog = await completeOrNull(Promise.all([
    loadActiveModels(supabase),
    loadActiveVariants(supabase, { types: ['color'] }),
    loadCatalogImages(supabase)
  ]))
  if (!catalog) return <CatalogUnavailable title="Modelos" retryHref="/admin/modelos" />
  const [models, colorVariants, catalogImages] = catalog

  // Models arrive by sort_order; the page groups them by category.
  models.sort((a, b) => a.category < b.category ? -1 : a.category > b.category ? 1 : 0)

  return (
    <ModelManagement 
      models={models}
      colorVariants={colorVariants.map(({ model_id, value, sort_order }) => ({ model_id, value, sort_order }))}
      catalogImages={catalogImages}
    />
  )
}
