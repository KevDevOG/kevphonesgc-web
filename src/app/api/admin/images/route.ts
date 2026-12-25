import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { PublicImageError, processPublicImageInTurn } from '@/lib/images/process-public-image'
import { MAX_UPLOAD_BYTES, getUploadPlace } from '@/lib/images/public-image-paths'

const ADMIN_ID = '76320352-4c29-42ad-a105-345e0b5928dd'

export const maxDuration = 60

const json = (body: Record<string, unknown>, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

/**
 * The way into the public buckets. The original only exists in memory during this request: what is
 * stored is a new file without metadata, and if that fails nothing is stored.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== ADMIN_ID) return json({ error: 'Tu sesión ha caducado. Vuelve a entrar en el panel e inténtalo de nuevo.' }, 401)

  // A form of another website cannot send this type without asking first
  if (request.headers.get('content-type') !== 'application/octet-stream') return json({ error: 'Petición no válida.' }, 415)

  const place = getUploadPlace(new URL(request.url).searchParams)
  if (!place) return json({ error: 'Petición no válida.' }, 400)
  // A device cannot be checked: its photos are uploaded before it exists
  if (place.modelId) {
    const { data: model, error } = await supabase.from('device_models').select('id').eq('id', place.modelId).maybeSingle()
    if (error) return json({ error: 'No se ha podido comprobar el modelo. Inténtalo de nuevo.' }, 500)
    if (!model) return json({ error: 'Petición no válida.' }, 400)
  }

  if (Number(request.headers.get('content-length')) > MAX_UPLOAD_BYTES) return json({ error: 'La imagen es demasiado grande.' }, 413)
  let original: Uint8Array
  try {
    original = new Uint8Array(await request.arrayBuffer())
  } catch {
    return json({ error: 'La subida se ha interrumpido. Inténtalo de nuevo.' }, 400)
  }
  if (original.length === 0) return json({ error: 'No se ha recibido la imagen. Inténtalo de nuevo.' }, 400)
  if (original.length > MAX_UPLOAD_BYTES) return json({ error: 'La imagen es demasiado grande.' }, 413)

  try {
    const image = await processPublicImageInTurn(original)
    const path = place.getPath(image.extension)
    // With the server key: this keeps working if the browser is no longer allowed to write in the buckets
    const { error } = await createSupabaseAdminClient().storage
      .from(place.bucket)
      .upload(path, image.data, { contentType: image.contentType, upsert: false })
    if (error) throw error
    return json({ path })
  } catch (error) {
    if (error instanceof PublicImageError) return json({ error: error.message }, 422)
    console.error('[images] Upload failed:', error instanceof Error ? error.message : 'unknown error')
    return json({ error: 'No se ha podido guardar la imagen. Inténtalo de nuevo.' }, 500)
  }
}
