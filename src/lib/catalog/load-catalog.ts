import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows, IncompleteReadError } from '@/lib/supabase/fetch-all-rows'

export type CatalogModel = {
  id: string
  category: string
  brand: string
  name: string
  supports_battery_health: boolean
  supports_cycles: boolean
  sort_order: number
}

export type CatalogVariant = {
  id: string
  model_id: string
  variant_type: string
  value: string
  sort_order: number
}

export type CatalogCompatibility = {
  id: string
  model_id: string
  parent_variant_type: string
  parent_value: string
  child_variant_type: string
  child_value: string
}

export type CatalogImage = {
  id: string
  model_id: string
  color: string
  storage_path: string
}

type Filters = {
  /** Only active models of this category. */
  category?: string
  /** Only these variant types. */
  types?: string[]
}

// Every loader uses the client it receives (same permissions as before) and returns the whole
// list in display order, or throws.

export function loadActiveModels(supabase: SupabaseClient, { category }: Pick<Filters, 'category'> = {}) {
  return fetchAllRows<CatalogModel>('device_models', () => {
    const query = supabase
      .from('device_models')
      .select('id, category, brand, name, supports_battery_health, supports_cycles, sort_order', { count: 'exact' })
      .eq('active', true)
    return category ? query.eq('category', category) : query
  }, ['sort_order'])
}

export function loadActiveVariants(supabase: SupabaseClient, { category, types }: Filters = {}) {
  return fetchAllRows<CatalogVariant>('device_model_variants', () => {
    const columns = 'id, model_id, variant_type, value, sort_order'
    // The empty inner join filters by model without returning model columns or listing model ids.
    let query = category
      ? supabase
          .from('device_model_variants')
          .select<string, CatalogVariant>(`${columns}, device_models!inner()`, { count: 'exact' })
          .eq('device_models.category', category)
          .eq('device_models.active', true)
      : supabase
          .from('device_model_variants')
          .select<string, CatalogVariant>(columns, { count: 'exact' })
    query = query.eq('active', true)
    return types ? query.in('variant_type', types) : query
  }, ['sort_order'])
}

export function loadCompatibilities(supabase: SupabaseClient) {
  return fetchAllRows<CatalogCompatibility>('device_variant_compatibility', () =>
    supabase
      .from('device_variant_compatibility')
      .select('id, model_id, parent_variant_type, parent_value, child_variant_type, child_value', { count: 'exact' })
  )
}

export function loadCatalogImages(supabase: SupabaseClient, { category }: Pick<Filters, 'category'> = {}) {
  return fetchAllRows<CatalogImage>('device_model_catalog_images', () => {
    const columns = 'id, model_id, color, storage_path'
    return category
      ? supabase
          .from('device_model_catalog_images')
          .select<string, CatalogImage>(`${columns}, device_models!inner()`, { count: 'exact' })
          .eq('device_models.category', category)
          .eq('device_models.active', true)
      : supabase
          .from('device_model_catalog_images')
          .select<string, CatalogImage>(columns, { count: 'exact' })
  })
}

/**
 * Waits for a catalog read. Returns null when any part of it is incomplete, so the page shows a
 * notice instead of a form built from missing data. Any other error is not hidden.
 */
export async function completeOrNull<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read
  } catch (error) {
    if (!(error instanceof IncompleteReadError)) throw error
    console.error(`[catalog] ${error.message}`, error.cause ?? '')
    return null
  }
}
