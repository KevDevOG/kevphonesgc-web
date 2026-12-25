// Photo rules of public sale requests, shared by the form, the server actions and the admin panel.
// finalize_public_sale_request() (migration 067) applies the same rules in the database.

export type SlotPhotoType =
  | 'front_off' | 'front_on' | 'back' | 'right_side' | 'left_side' | 'top' | 'bottom'
  | 'box_front' | 'box_back'
export type SalePhotoType = SlotPhotoType | 'extra'

export type PhotoDevice = { deviceCondition: string; fullyFunctional: boolean }

const DEVICE_TYPES: SlotPhotoType[] = ['front_off', 'front_on', 'back', 'right_side', 'left_side', 'top', 'bottom']
const BOX_TYPES: SlotPhotoType[] = ['box_front', 'box_back']

export const MAX_EXTRA_PHOTOS = 3

/** What the form requested before migration 067. Pages opened before a deployment still send it. */
export const LEGACY_PHOTO_TYPES: SalePhotoType[] = [...DEVICE_TYPES, 'extra', 'extra', 'extra']

export const SALE_PHOTO_LABELS: Record<SalePhotoType, string> = {
  front_off: 'Frontal apagada',
  front_on: 'Frontal encendida',
  back: 'Trasera',
  right_side: 'Lado derecho',
  left_side: 'Lado izquierdo',
  top: 'Parte superior',
  bottom: 'Parte inferior',
  box_front: 'Caja por delante',
  box_back: 'Caja por detrás',
  extra: 'Foto extra'
}

/** Photos to request for a device, in display order. The extra ones are not listed. */
export function getPhotoPlan({ deviceCondition, fullyFunctional }: PhotoDevice): {
  required: SlotPhotoType[]
  optional: SlotPhotoType[]
} {
  if (deviceCondition === 'sealed') return { required: BOX_TYPES, optional: [] }

  const required = DEVICE_TYPES.filter(type =>
    type === 'front_off' || type === 'back' || (type === 'front_on' && fullyFunctional))
  return { required, optional: DEVICE_TYPES.filter(type => !required.includes(type)) }
}

/** Error of the photo types sent for a device, or null if they are valid. */
export function getPhotoTypesError(device: PhotoDevice, types: string[]): string | null {
  const slots = types.filter(type => type !== 'extra')

  if (slots.some(type => !DEVICE_TYPES.includes(type as SlotPhotoType) && !BOX_TYPES.includes(type as SlotPhotoType))) {
    return 'Tipo de foto no válido.'
  }
  if (new Set(slots).size !== slots.length) return 'Foto duplicada.'
  if (types.length - slots.length > MAX_EXTRA_PHOTOS) return 'Demasiadas fotos extra.'

  const hasAll = (needed: SlotPhotoType[]) => needed.every(type => slots.includes(type))
  const hasBox = BOX_TYPES.some(type => slots.includes(type))

  if (device.deviceCondition === 'sealed') {
    // Without box photos, the seven photos of the previous form are still accepted
    if (!hasAll(hasBox ? BOX_TYPES : DEVICE_TYPES)) return 'Faltan fotos obligatorias.'
    return hasBox && slots.length > BOX_TYPES.length ? 'Combinación de fotos no válida.' : null
  }

  if (hasBox) return 'Combinación de fotos no válida.'
  return hasAll(getPhotoPlan(device).required) ? null : 'Faltan fotos obligatorias.'
}

// Same limits as the private "sale-request-images" bucket
const ACCEPTED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
const MAX_FILE_SIZE = 8 * 1024 * 1024

export const PHOTO_INPUT_ACCEPT = 'image/jpeg,image/png,image/webp,.heic,.heif'

type PhotoFile = Pick<File, 'name' | 'type' | 'size'>

/** Type to upload the file with. Some browsers leave the type of HEIC files empty. */
export function getPhotoMimeType(file: PhotoFile): string | null {
  if (ACCEPTED_MIME_TYPES.includes(file.type)) return file.type
  const name = file.name.toLowerCase()
  if (name.endsWith('.heic')) return 'image/heic'
  if (name.endsWith('.heif')) return 'image/heif'
  return null
}

export function getPhotoFileError(file: PhotoFile): string | null {
  if (!getPhotoMimeType(file)) return 'Formato no soportado. Usa JPEG, PNG, WEBP o HEIC.'
  if (file.size === 0) return 'El archivo está vacío. Elige otra foto.'
  if (file.size > MAX_FILE_SIZE) return 'El archivo es demasiado grande. Máximo 8 MB.'
  return null
}
