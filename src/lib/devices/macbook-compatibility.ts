export type ChipCompatibilityRow = { child_variant_type: string; child_value: string }

export type MacbookConfig = {
  chip: string | null
  memory: string | null
  storage: string | null
}

export const COMPATIBILITY_UNAVAILABLE_ERROR =
  'No se ha podido comprobar la configuración del MacBook. No se ha guardado ningún cambio. Inténtalo de nuevo en unos minutos.'

/**
 * Validates a MacBook configuration against the options compatible with its chip.
 * `rows` are the compatibility rows of the selected model and chip, or null if the query failed.
 * Returns the message for the user, or null when the configuration is valid.
 *
 * Chip, memory and storage are always required, whatever rows are returned. Every catalog chip
 * has compatible memory and storage, so a failed query or a missing list of either means the
 * check could not be done: it is never reported as an incompatible combination and never lets
 * the device be saved.
 */
export function getMacbookConfigError(
  { chip, memory, storage }: MacbookConfig,
  rows: ReadonlyArray<ChipCompatibilityRow> | null | undefined
): string | null {
  if (!chip) return 'Selecciona el procesador del MacBook.'

  const optionsFor = (type: string) =>
    (rows ?? []).filter(r => r.child_variant_type === type).map(r => r.child_value)

  const memories = optionsFor('memory')
  const storages = optionsFor('storage')
  if (memories.length === 0 || storages.length === 0) return COMPATIBILITY_UNAVAILABLE_ERROR

  if (!memory) return 'Selecciona la memoria del MacBook.'
  if (!memories.includes(memory)) {
    return 'La memoria seleccionada no es compatible con el procesador seleccionado.'
  }

  if (!storage) return 'Selecciona la capacidad del MacBook.'
  if (!storages.includes(storage)) {
    return 'La capacidad seleccionada no es compatible con el procesador seleccionado.'
  }

  return null
}
