// Reads the structure of an image file, without decoding it. No imports: shared by the server, the
// tests and scripts/sanitize-public-images.mjs.
//
// It works with a list of what is allowed, not of what is known to be private: anything that is not
// needed to draw the image is reported, including metadata formats that do not exist yet.

export type ImageType = 'jpeg' | 'png' | 'webp' | 'heic'

const text = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end))

const u16 = (bytes: Uint8Array, at: number) => (bytes[at] << 8) | bytes[at + 1]
const u32 = (bytes: Uint8Array, at: number) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0
const u32le = (bytes: Uint8Array, at: number) => ((bytes[at + 3] << 24) | (bytes[at + 2] << 16) | (bytes[at + 1] << 8) | bytes[at]) >>> 0

/** Real format from the first bytes: neither the name nor the declared type can be trusted. */
export function detectImageType(bytes: Uint8Array): ImageType | null {
  if (bytes.length < 12) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (u32(bytes, 0) === 0x89504e47 && u32(bytes, 4) === 0x0d0a1a0a) return 'png'
  if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 12) === 'WEBP') return 'webp'
  if (text(bytes, 4, 8) === 'ftyp' && /^(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(text(bytes, 8, 12))) return 'heic'
  return null
}

const JPEG_APP_NAMES: Record<number, string> = { 0xe2: 'APP2', 0xed: 'IPTC', 0xeb: 'C2PA', 0xfe: 'comentario' }

function findInJpeg(bytes: Uint8Array): string[] {
  const found: string[] = []
  let at = 2

  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return [...found, 'estructura no válida']
    const marker = bytes[at + 1]
    if (marker === 0xff) { at++; continue }
    if (marker === 0xd9) return at + 2 === bytes.length ? found : [...found, 'datos tras la imagen']
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue }
    if (at + 4 > bytes.length) break

    const size = u16(bytes, at + 2)
    const end = at + 2 + size
    if (size < 2 || end > bytes.length) break
    const isApp = marker >= 0xe0 && marker <= 0xef

    if (isApp || marker === 0xfe) {
      const id = text(bytes, at + 4, Math.min(end, at + 34))
      const isPlainJfif = marker === 0xe0 && id.startsWith('JFIF\0') && size === 16
      const isAdobeColor = marker === 0xee && id.startsWith('Adobe') && size === 14
      if (marker === 0xe1) found.push(id.startsWith('Exif\0') ? 'EXIF' : id.startsWith('http://ns.adobe.com/') ? 'XMP' : 'APP1')
      else if (marker === 0xe2 && id.startsWith('ICC_PROFILE\0')) found.push('ICC')
      else if (!isPlainJfif && !isAdobeColor) found.push(JPEG_APP_NAMES[marker] ?? `APP${marker - 0xe0}`)
    }

    at = end
    if (marker === 0xda) {
      // Compressed data, up to the next marker that is not part of it
      while (at + 1 < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0 && !(bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7))) at++
    }
  }

  return [...found, 'archivo incompleto']
}

const PNG_IMAGE_CHUNKS = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'bKGD', 'pHYs', 'cICP'])

function findInPng(bytes: Uint8Array): string[] {
  const found: string[] = []
  let at = 8

  while (at + 12 <= bytes.length) {
    const type = text(bytes, at + 4, at + 8)
    const end = at + 12 + u32(bytes, at)
    if (end > bytes.length) break
    if (type === 'eXIf') found.push('EXIF')
    else if (type === 'iCCP') found.push('ICC')
    else if (!PNG_IMAGE_CHUNKS.has(type)) found.push(`PNG ${type}`)
    if (type === 'IEND') return end === bytes.length ? found : [...found, 'datos tras la imagen']
    at = end
  }

  return [...found, 'archivo incompleto']
}

const WEBP_IMAGE_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF'])

function findInWebp(bytes: Uint8Array): string[] {
  const found: string[] = []
  const end = 8 + u32le(bytes, 4)
  if (end > bytes.length) return ['archivo incompleto']
  let at = 12

  while (at + 8 <= end) {
    const type = text(bytes, at, at + 4)
    if (type === 'EXIF' || type === 'XMP ') found.push(type.trim())
    else if (type === 'ICCP') found.push('ICC')
    else if (!WEBP_IMAGE_CHUNKS.has(type)) found.push(`WebP ${type}`)
    const size = u32le(bytes, at + 4)
    at += 8 + size + (size % 2)
  }

  return end === bytes.length ? found : [...found, 'datos tras la imagen']
}

/**
 * What the file carries apart from the image: names only, never the values. An empty list means that
 * there is nothing else in it. A format that cannot be read is never reported as clean.
 */
export function findExtraData(bytes: Uint8Array): string[] {
  const type = detectImageType(bytes)
  const found = type === 'jpeg' ? findInJpeg(bytes)
    : type === 'png' ? findInPng(bytes)
    : type === 'webp' ? findInWebp(bytes)
    : ['formato no comprobable']
  return [...new Set(found)]
}
