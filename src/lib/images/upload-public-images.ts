import { MAX_UPLOAD_BYTES, getUploadUrl, type UploadTarget } from './public-image-paths'

// Browser side of the uploads to the public buckets. The metadata is removed in the server
// (/api/admin/images): here a photo is only converted when the server could not receive it.

const MAX_CONVERTED_SIDE = 2400
const PARALLEL_UPLOADS = 3
const UPLOAD_TIMEOUT_MS = 90_000

const isHeic = (file: File) => /^image\/hei[cf]/.test(file.type) || /\.hei[cf]$/i.test(file.name)

async function drawImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

function toBlob(image: HTMLImageElement, maxSide: number, type: string): Promise<Blob | null> {
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.naturalWidth * scale)
  canvas.height = Math.round(image.naturalHeight * scale)
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise(resolve => canvas.toBlob(resolve, type, 0.95))
}

/** The same file, unless it is HEIC (the server cannot read it; Safari can) or too big to be sent. */
async function prepareImage(file: File): Promise<Blob> {
  if (!isHeic(file) && file.size <= MAX_UPLOAD_BYTES) return file

  let image: HTMLImageElement
  try {
    image = await drawImage(file)
  } catch {
    throw new Error(isHeic(file)
      ? `Este navegador no puede leer «${file.name}» porque es HEIC. Añádela desde el iPhone o guárdala antes como JPEG (en un Mac: Vista Previa → Archivo → Exportar → JPEG).`
      : `No se ha podido leer «${file.name}». Puede estar dañada: vuelve a guardarla o elige otra.`)
  }

  // PNG keeps the transparency; if that is still too big, smaller
  const attempts: [number, string][] = file.type === 'image/png' || file.type === 'image/webp'
    ? [[MAX_CONVERTED_SIDE, 'image/png'], [1200, 'image/png']]
    : [[MAX_CONVERTED_SIDE, 'image/jpeg'], [1600, 'image/jpeg']]
  for (const [maxSide, type] of attempts) {
    const blob = await toBlob(image, maxSide, type)
    if (blob && blob.size <= MAX_UPLOAD_BYTES) return blob
  }
  throw new Error(`No se ha podido reducir «${file.name}». Elige una imagen más pequeña.`)
}

async function uploadPublicImage(file: File, target: UploadTarget): Promise<string> {
  const body = await prepareImage(file)

  let response: Response
  try {
    response = await fetch(getUploadUrl(target), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS)
    })
  } catch {
    throw new Error(`No se ha podido subir «${file.name}» por un problema de conexión. Inténtalo de nuevo.`)
  }

  const result = await response.json().catch(() => null)
  if (!response.ok || typeof result?.path !== 'string') {
    throw new Error(`No se ha subido «${file.name}». ${result?.error ?? 'Inténtalo de nuevo.'}`)
  }
  return result.path
}

/**
 * Uploads the photos and returns their paths in the same order. The finished ones are kept in
 * `uploaded`: trying again after an error only sends those that are missing.
 */
export async function uploadPublicImages(files: File[], target: UploadTarget, uploaded = new Map<File, string>()): Promise<string[]> {
  const pending = files.filter(file => !uploaded.has(file))
  const errors: Error[] = []

  const work = async () => {
    for (let file = pending.shift(); file && errors.length === 0; file = pending.shift()) {
      try {
        uploaded.set(file, await uploadPublicImage(file, target))
      } catch (error) {
        errors.push(error as Error)
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_UPLOADS }, work))

  if (errors.length > 0) throw errors[0]
  return files.map(file => uploaded.get(file)!)
}
