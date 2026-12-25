// Only for the server: uses Sharp. Shared with scripts/sanitize-public-images.mjs.
import sharp, { type OutputInfo, type SharpOptions } from 'sharp'
import { detectImageType, findExtraData } from '@/lib/images/image-metadata'

/** Longest side of a photo. Never enlarges. */
const MAX_PHOTO_SIDE = 2000
/** Images with transparency are the catalogue ones: PNG has no quality setting, so its size depends on this. */
const MAX_TRANSPARENT_SIDE = 1200
const JPEG_QUALITY = 85
/** A 48 megapixel iPhone photo fits. Stops files made to exhaust the memory: they can be tiny and huge once open. */
const MAX_INPUT_PIXELS = 50_000_000

export type PublicImage = {
  data: Buffer
  contentType: 'image/jpeg' | 'image/png'
  extension: 'jpg' | 'png'
  width: number
  height: number
}

export class PublicImageError extends Error {}

export const HEIC_NOT_SUPPORTED_ERROR = 'No se puede convertir esta foto HEIC. Súbela desde el iPhone o guárdala antes como JPEG (en un Mac: Vista Previa → Archivo → Exportar → JPEG).'
export const IMAGE_FORMAT_ERROR = 'Formato de imagen no compatible. Usa JPEG, PNG o WebP.'
export const IMAGE_DIMENSIONS_ERROR = 'La imagen tiene demasiados píxeles (el máximo es 50 megapíxeles). Elige una más pequeña.'
export const IMAGE_UNREADABLE_ERROR = 'La imagen está dañada o incompleta. Vuelve a guardarla o elige otra.'

/**
 * The only way to get an image ready for a public bucket: a new file with nothing but the pixels.
 * Upright, in sRGB, without metadata and with a reasonable size. Throws instead of returning
 * something that could not be processed or checked.
 */
export async function processPublicImage(input: Uint8Array): Promise<PublicImage> {
  const type = detectImageType(input)
  if (type === 'heic') throw new PublicImageError(HEIC_NOT_SUPPORTED_ERROR)
  if (!type) throw new PublicImageError(IMAGE_FORMAT_ERROR)

  let result: { data: Buffer; info: OutputInfo }
  let isTransparent: boolean
  try {
    // Only reads the header
    const { width, height, hasAlpha } = await sharp(input, { limitInputPixels: false }).metadata()
    if (width * height > MAX_INPUT_PIXELS) throw new PublicImageError(IMAGE_DIMENSIONS_ERROR)

    const options: SharpOptions = { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }
    isTransparent = hasAlpha && !(await sharp(input, options).stats()).isOpaque

    const side = isTransparent ? MAX_TRANSPARENT_SIDE : MAX_PHOTO_SIDE
    // Sharp converts to sRGB and leaves out every kind of metadata unless it is told to keep it
    const image = sharp(input, options)
      .autoOrient()
      .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })

    result = await (isTransparent
      ? image.png({ compressionLevel: 9, adaptiveFiltering: true })
      : image.flatten({ background: '#ffffff' }).jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
    ).toBuffer({ resolveWithObject: true })
  } catch (error) {
    if (error instanceof PublicImageError) throw error
    throw new PublicImageError(IMAGE_UNREADABLE_ERROR)
  }

  const extra = findExtraData(result.data)
  if (extra.length > 0) throw new Error(`Processed image still has extra data: ${extra.join(', ')}`)

  return {
    data: result.data,
    contentType: isTransparent ? 'image/png' : 'image/jpeg',
    extension: isTransparent ? 'png' : 'jpg',
    width: result.info.width,
    height: result.info.height
  }
}

let lastInTurn: Promise<unknown> = Promise.resolve()

/**
 * The same, one image at a time. Vercel can send several requests to the same instance, which has
 * 2 GB of memory for all of them.
 */
export function processPublicImageInTurn(input: Uint8Array): Promise<PublicImage> {
  const result = lastInTurn.then(() => processPublicImage(input))
  lastInTurn = result.catch(() => {})
  return result
}
