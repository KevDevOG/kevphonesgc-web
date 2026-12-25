/** Days after which a price should be reviewed again. */
export const REVIEW_DAYS = 30
/** Configurations shown as "most quoted". */
export const TOP_DEMAND = 20
/** A change this large is highlighted before saving: it may be a typing mistake. */
const LARGE_CHANGE = 0.2
const MIN_PRICE = 30
const MAX_PRICE = 10000

export type SavedPrice = {
  max_price: number
  active: boolean
  /** `updated_at` exactly as the database returned it: it identifies this version of the price. */
  version: string
  /** Day of the last review in the Canary Islands (YYYY-MM-DD), or null without a review on record. */
  reviewedOn: string | null
}

/** Not saved yet. It keeps the version and the price that were on screen when the edit started. */
export type PriceEdit = {
  /** What was typed, or undefined when the current price was marked as reviewed. */
  text?: string
  version: string | null
  price: number | null
}

export type PriceChange =
  | { type: 'new' | 'price'; price: number }
  | { type: 'review' }
  | { type: 'invalid' }
  /** The saved price changed after this edit started: the administrator has to decide again. */
  | { type: 'outdated' }

export type PriceChangeInput = { model_id: string; storage: string; ideal_price: number | null; version: string | null }

export const getPriceKey = (modelId: string, storage: string) => `${modelId}_${storage}`

/** "850", "850,5" or "850.50". Anything else, "1.200" included, is not guessed: returns null. */
export function parseIdealPrice(text: string): number | null {
  if (!/^\d+([.,]\d{1,2})?$/.test(text.trim())) return null
  const price = Number(text.trim().replace(',', '.'))
  return price >= MIN_PRICE && price <= MAX_PRICE ? price : null
}

/** What an edit would save now, or null when there is nothing to save. */
export function getPriceChange(saved: SavedPrice | undefined, edit: PriceEdit | undefined, today: string): PriceChange | null {
  if (!edit) return null
  const outdated = (saved?.version ?? null) !== edit.version

  if (edit.text === undefined) {
    if (!outdated) return { type: 'review' }
    // The same price was reviewed meanwhile, here or in another tab
    return saved?.max_price === edit.price && saved?.reviewedOn === today ? null : { type: 'outdated' }
  }

  const price = parseIdealPrice(edit.text)
  if (saved ? price === saved.max_price : edit.text.trim() === '') return null
  if (outdated) return { type: 'outdated' }
  if (price === null) return { type: 'invalid' }
  return { type: saved ? 'price' : 'new', price }
}

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000

export function getReview(reviewedOn: string | null, today: string) {
  if (!reviewedOn) return { pending: true, label: 'Sin revisión registrada' }
  const days = dayNumber(today) - dayNumber(reviewedOn)
  const date = new Date(`${reviewedOn}T00:00:00Z`)
    .toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  return days >= REVIEW_DAYS
    ? { pending: true, label: `Hace ${days} días (${date})` }
    : { pending: false, label: `Revisado el ${date}` }
}

export function getPriceDifference(before: number, after: number) {
  const amount = Number((after - before).toFixed(2))
  const ratio = amount / before
  const sign = amount > 0 ? '+' : ''
  return {
    label: `${sign}${formatPrice(amount)} (${sign}${(ratio * 100).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %)`,
    large: Math.abs(ratio) >= LARGE_CHANGE
  }
}

/** Same in the server and in every browser: whole euros without decimals, the rest with two. */
export const formatPrice = (price: number) =>
  `${price.toFixed(Number.isInteger(price) ? 0 : 2).replace('.', ',')} €`

export const formatRange = (price: number) => `${formatPrice(price - 30).replace(' €', '')}–${formatPrice(price)}`

export const PRICES_UNCONFIRMED_ERROR = 'No se ha podido confirmar si los precios se han guardado. Comprueba los precios actuales antes de repetirlo.'
export const PRICES_OUTDATED_ERROR = 'Algún precio ha cambiado desde que lo abriste, quizá en otra pestaña. No se ha guardado nada. Revisa las configuraciones señaladas.'

/** Errors raised by the SQL function `save_quote_base_prices`. */
const SAVE_ERRORS: Record<string, string> = {
  quote_prices_outdated: PRICES_OUTDATED_ERROR,
  quote_prices_invalid: 'No se han recibido bien los cambios. No se ha guardado ningún precio. Recarga la página e inténtalo de nuevo.',
  quote_price_amount_invalid: 'Hay un precio no válido: debe estar entre 30 € y 10.000 €, con dos decimales como máximo. No se ha guardado ninguno.',
  quote_price_configuration_invalid: 'Alguna configuración ya no está activa en el catálogo. No se ha guardado ningún precio. Recarga la página.'
}

/** Says "nothing was saved" only when the database answered so. */
export function getPriceSaveError({ code, message = '' }: { code?: string; message?: string }): string {
  if (Object.hasOwn(SAVE_ERRORS, message)) return SAVE_ERRORS[message]
  if (!code || !/^([0-9A-Z]{5}|PGRST\d{3})$/.test(code)) return PRICES_UNCONFIRMED_ERROR
  return 'No se han podido guardar los precios. No se ha guardado ninguno. Inténtalo de nuevo.'
}
