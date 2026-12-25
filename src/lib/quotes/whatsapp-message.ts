export const CONDITION_LABELS: Record<string, string> = {
  sealed: 'Precintado',
  like_new: 'Como nuevo',
  good: 'Buen estado',
  marked: 'Con marcas'
}

/**
 * Data shown in the message. Only what the visitor already sees on the page: never pass ids or the
 * quote token here, because the message travels in the wa.me URL.
 */
export type QuoteMessageDetails = {
  quoteMode: 'sell' | 'trade_in'
  modelName: string
  storage: string
  condition: string
  sealedPurchaseType?: string | null
  batteryHealth?: number | null
  targetDevice?: { model_name: string; storage?: string | null; color?: string | null } | null
  /** Null when the quote needs a manual review: the message then contains no amounts. */
  result: {
    estimatedMin: number
    estimatedMax: number
    differenceMin?: number
    differenceMax?: number
    direction?: 'customer_pays' | 'kevphones_pays' | 'mixed' | 'equal'
  } | null
  originalParts?: boolean | null
  fullyFunctional?: boolean | null
  blocked?: boolean | null
}

function differenceLine(result: NonNullable<QuoteMessageDetails['result']>): string | null {
  const { direction, differenceMin, differenceMax } = result
  if (!direction || differenceMin === undefined || differenceMax === undefined) return null
  if (direction === 'customer_pays') return `Diferencia estimada a pagar: ${differenceMin} € – ${differenceMax} €`
  if (direction === 'kevphones_pays') {
    return `Diferencia estimada a mi favor: ${Math.abs(differenceMax)} € – ${Math.abs(differenceMin)} €`
  }
  // The range touches or crosses zero: say who pays at each end instead of promising an even exchange
  const inFavor = Math.max(0, -differenceMin)
  const toPay = Math.max(0, differenceMax)
  if (inFavor > 0 && toPay > 0) {
    return `Diferencia estimada: entre ${inFavor} € a mi favor y ${toPay} € a pagar, pendiente de la revisión`
  }
  if (toPay > 0) return `Diferencia estimada: entre 0 € y ${toPay} € a pagar, pendiente de la revisión`
  if (inFavor > 0) return `Diferencia estimada: entre 0 € y ${inFavor} € a mi favor, pendiente de la revisión`
  return 'Diferencia estimada: 0 €, pendiente de la revisión'
}

/** Text prepared for WhatsApp. The visitor can edit it there and decides whether to send it. */
export function buildQuoteWhatsAppMessage(details: QuoteMessageDetails): string {
  const { result, targetDevice } = details
  const isTradeIn = details.quoteMode === 'trade_in'
  const isSealed = details.condition === 'sealed'

  const intro = isTradeIn
    ? 'Hola, quiero entregar mi iPhone como parte de pago.'
    : 'Hola, quiero vender mi iPhone.'
  const context = result
    ? 'Lo he valorado en kevphones.es:'
    : 'El cotizador de kevphones.es indica que necesita una revisión personal:'

  const issues = result ? [] : [
    details.originalParts === false && 'tiene piezas no originales',
    details.fullyFunctional === false && 'no funciona correctamente',
    details.blocked === true && 'no está libre de bloqueos'
  ].filter(Boolean)

  const lines = [
    isTradeIn && targetDevice &&
      `Dispositivo que me interesa: ${[targetDevice.model_name, targetDevice.storage, targetDevice.color].filter(Boolean).join(' ')}`,
    `${isTradeIn ? 'Mi iPhone' : 'Modelo'}: ${details.modelName}`,
    `Capacidad: ${details.storage}`,
    `Estado: ${CONDITION_LABELS[details.condition] ?? details.condition}`,
    isSealed && details.sealedPurchaseType === 'cash' && 'Compra: pagado al contado',
    isSealed && details.sealedPurchaseType === 'financed' && 'Compra: financiado',
    !isSealed && typeof details.batteryHealth === 'number' && `Batería: ${details.batteryHealth} %`,
    issues.length > 0 && `A tener en cuenta: ${issues.join(', ')}`,
    result && `Valoración orientativa: ${result.estimatedMin} € – ${result.estimatedMax} €`,
    isTradeIn && result && differenceLine(result)
  ].filter(Boolean)

  return `${intro} ${context}\n\n${lines.join('\n')}\n\n${result ? '¿Cómo podemos continuar?' : '¿Podéis revisarlo?'}`
}
