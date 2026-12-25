import type { SupabaseClient } from '@supabase/supabase-js'
import { findExtraData } from '@/lib/images/image-metadata'

export const IMAGES_NOT_SAFE_ERROR = 'Esta página está desactualizada y ha enviado las fotos sin quitarles los datos privados. Se han borrado y no se ha guardado ningún cambio. Recarga la página y vuelve a añadirlas.'
export const IMAGES_NOT_CHECKED_ERROR = 'No se han podido comprobar las fotos nuevas. No se ha guardado ningún cambio. Inténtalo de nuevo; si se repite, quita la foto y vuelve a añadirla.'

/**
 * Last check before a photo is linked: a tab opened before this version uploads straight to Storage.
 * Reads the new files as they were stored, and deletes those that carry anything else than the image.
 * Photos that are already linked are neither checked nor deleted. Returns the error, or null.
 */
export async function checkNewImages(
  supabase: SupabaseClient,
  bucket: 'device-images' | 'model-images',
  paths: string[]
): Promise<string | null> {
  if (paths.length === 0) return null

  const { data: linked, error } = await supabase
    .from(bucket === 'device-images' ? 'device_images' : 'device_model_catalog_images')
    .select('storage_path')
    .in('storage_path', paths)
  if (error) return IMAGES_NOT_CHECKED_ERROR

  const linkedPaths = new Set(linked.map(row => row.storage_path))
  const files = await Promise.all(paths.filter(path => !linkedPaths.has(path)).map(async path => {
    const { data } = await supabase.storage.from(bucket).download(path)
    return { path, extra: data && findExtraData(new Uint8Array(await data.arrayBuffer())) }
  }))

  const unsafe = files.filter(file => file.extra && file.extra.length > 0).map(file => file.path)
  if (unsafe.length > 0) {
    const { error: removeError } = await supabase.storage.from(bucket).remove(unsafe)
    if (removeError) console.error('[images] Could not delete unprocessed uploads:', unsafe.length, removeError.message)
    return IMAGES_NOT_SAFE_ERROR
  }

  return files.some(file => !file.extra) ? IMAGES_NOT_CHECKED_ERROR : null
}
