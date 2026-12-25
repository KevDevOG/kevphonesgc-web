/**
 * Converts a phone typed by a customer to the format wa.me needs: country code and number, only
 * digits. Without a prefix, only Spanish numbers are recognised; any other country needs "+" or
 * "00". Returns null when the number is not clearly valid, so no broken link is created.
 */
export function normalizeWhatsAppPhone(phone: string | null | undefined): string | null {
  // Separators, and the invisible marks that come with numbers copied from a contact card
  const compact = (phone ?? '').replace(/\(0\)/g, '').replace(/[\s\-‐-―().·/\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
  const match = /^(\+|00)?(\d+)$/.exec(compact)
  if (!match) return null
  const [, prefix, digits] = match

  if (!prefix) {
    if (/^[6-9]\d{8}$/.test(digits)) return `34${digits}`
    return /^34[6-9]\d{8}$/.test(digits) ? digits : null
  }
  if (digits.startsWith('34')) return /^34[6-9]\d{8}$/.test(digits) ? digits : null
  // E.164: no leading zero and 15 digits at most
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null
}

/** Link that opens the chat with the message written but not sent, or null without a valid phone. */
export function buildWhatsAppLink(phone: string | null | undefined, message?: string): string | null {
  const number = normalizeWhatsAppPhone(phone)
  if (!number) return null
  return `https://wa.me/${number}${message ? `?text=${encodeURIComponent(message)}` : ''}`
}

function firstName(name: string | null | undefined): string {
  const first = (name ?? '').trim().split(/\s+/)[0]
  if (!/^\p{L}[\p{L}'’-]+$/u.test(first)) return ''
  const isSingleCase = first === first.toLocaleLowerCase('es') || first === first.toLocaleUpperCase('es')
  return isSingleCase
    ? first[0].toLocaleUpperCase('es') + first.slice(1).toLocaleLowerCase('es')
    : first
}

/** First contact message. It makes no promise about prices, appointments or conditions. */
export function buildSaleRequestMessage(request: {
  customer_name: string | null
  storage: string | null
  device_models: { name: string } | null
}): string {
  const name = firstName(request.customer_name)
  const device = request.device_models
    ? [request.device_models.name, request.storage].filter(Boolean).join(' ')
    : 'dispositivo'
  return `Hola${name ? ` ${name}` : ''}, te escribo de KevPhones por la solicitud que nos enviaste sobre tu ${device}. ¿Sigue disponible?`
}
