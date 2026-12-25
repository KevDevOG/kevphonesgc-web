/**
 * Reads a list of photo paths sent by the form. `[]` is a valid answer ("no photos"); a missing,
 * broken or partly empty list returns `null`, so it is never mistaken for an empty one.
 */
export function parseImagePaths(raw: unknown): string[] | null {
  if (typeof raw !== 'string') return null
  try {
    const paths: unknown = JSON.parse(raw)
    if (!Array.isArray(paths)) return null
    return paths.every(path => typeof path === 'string' && path !== '') ? paths : null
  } catch {
    return null
  }
}

export const DEVICE_IMAGES_INVALID_ERROR = 'No se ha recibido bien la lista de fotos. No se ha guardado ningún cambio. Recarga la página e inténtalo de nuevo.'
export const DEVICE_FORM_OUTDATED_ERROR = 'Este dispositivo ha cambiado desde que abriste el formulario, así que no se han guardado estos cambios. Recarga la página para ver los datos actuales.'
export const DEVICE_SAVE_UNCONFIRMED_ERROR = 'No se ha podido confirmar si los cambios se han guardado. Recarga la página y compruébalo antes de repetirlos.'

/** Errors raised by the SQL function `update_device_with_images`. */
const EDIT_ERRORS: Record<string, string> = {
  device_not_found: 'Este dispositivo ya no existe. No se ha guardado ningún cambio.',
  device_not_available: 'Este dispositivo ya está vendido. No se ha guardado ningún cambio.',
  device_form_outdated: DEVICE_FORM_OUTDATED_ERROR,
  device_images_invalid: DEVICE_IMAGES_INVALID_ERROR,
  device_images_repeated: 'Hay una foto repetida. No se ha guardado ningún cambio.',
  device_images_foreign: 'Hay una foto que no pertenece a este dispositivo. No se ha guardado ningún cambio.',
  device_images_not_uploaded: 'Falta el archivo de alguna foto. No se ha guardado ningún cambio. Quita la foto que no se vea y vuelve a añadirla.',
  device_published_without_images: 'Un dispositivo publicado necesita al menos una foto. No se ha guardado ningún cambio.',
  device_purchase_missing: 'Faltan campos obligatorios del dispositivo.'
}

/** Errors raised by the SQL function `publish_device`. */
const PUBLISH_ERRORS: Record<string, string> = {
  device_not_found: 'El dispositivo no existe.',
  device_not_available: 'Solo se pueden publicar dispositivos en estado disponible.',
  device_without_images: 'Añade al menos una foto real antes de publicar el dispositivo.'
}

type DatabaseError = { code?: string; message?: string; details?: string | null }

/** Without a database or API code there was no answer: the change may have been completed. */
const isUnconfirmed = (code?: string) => !code || !/^([0-9A-Z]{5}|PGRST\d{3})$/.test(code)

/** Message for a failed save. Says "nothing was saved" only when the database answered so. */
export function getDeviceEditError({ code, message = '', details }: DatabaseError): string {
  if (Object.hasOwn(EDIT_ERRORS, message)) return EDIT_ERRORS[message]
  if (code === '23505' && `${message} ${details ?? ''}`.includes('imei_serial')) {
    return 'Ya existe un dispositivo registrado con ese IMEI o número de serie.'
  }
  if (isUnconfirmed(code)) return DEVICE_SAVE_UNCONFIRMED_ERROR
  return 'No se pudo actualizar el dispositivo. No se ha guardado ningún cambio. Inténtalo de nuevo.'
}

export function getDevicePublishError({ code, message = '' }: DatabaseError): string {
  if (Object.hasOwn(PUBLISH_ERRORS, message)) return PUBLISH_ERRORS[message]
  if (isUnconfirmed(code)) return 'No se ha podido confirmar si el dispositivo se ha publicado. Recarga la página y compruébalo.'
  return 'No se pudo publicar el dispositivo. Inténtalo de nuevo.'
}
