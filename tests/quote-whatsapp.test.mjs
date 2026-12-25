import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildQuoteWhatsAppMessage } from '../src/lib/quotes/whatsapp-message.ts'
import { buildWhatsAppLink } from '../src/lib/sale-requests/whatsapp.ts'

const base = {
  quoteMode: 'sell',
  modelName: 'iPhone 15 Pro',
  storage: '128 GB',
  condition: 'good',
  sealedPurchaseType: '',
  batteryHealth: 91,
  targetDevice: null,
  result: { estimatedMin: 400, estimatedMax: 430 },
  originalParts: true,
  fullyFunctional: true,
  blocked: false
}
const target = { model_name: 'iPhone 16', storage: '256 GB', color: 'Negro' }
const tradeIn = (result) => buildQuoteWhatsAppMessage({ ...base, quoteMode: 'trade_in', targetDevice: target, result: { ...base.result, ...result } })

describe('buildQuoteWhatsAppMessage', () => {
  it('writes the whole message of a direct sale', () => {
    assert.equal(buildQuoteWhatsAppMessage(base), [
      'Hola, quiero vender mi iPhone. Lo he valorado en kevphones.es:', '',
      'Modelo: iPhone 15 Pro', 'Capacidad: 128 GB', 'Estado: Buen estado', 'Batería: 91 %',
      'Valoración orientativa: 400 € – 430 €', '', '¿Cómo podemos continuar?'
    ].join('\n'))
  })

  it('omits the battery when it does not apply and says how a sealed iPhone was bought', () => {
    assert.doesNotMatch(buildQuoteWhatsAppMessage({ ...base, batteryHealth: null }), /Batería/)
    const sealed = buildQuoteWhatsAppMessage({ ...base, condition: 'sealed', sealedPurchaseType: 'financed', batteryHealth: 0 })
    assert.match(sealed, /Estado: Precintado\nCompra: financiado\n/)
    assert.doesNotMatch(sealed, /Batería/)
    assert.match(buildQuoteWhatsAppMessage({ ...base, condition: 'sealed', sealedPurchaseType: 'cash' }), /Compra: pagado al contado/)
    assert.doesNotMatch(buildQuoteWhatsAppMessage({ ...base, sealedPurchaseType: 'cash' }), /Compra:/)
  })

  it('includes the wanted device and the difference of a trade-in', () => {
    const pays = tradeIn({ direction: 'customer_pays', differenceMin: 71, differenceMax: 101 })
    assert.match(pays, /como parte de pago/)
    assert.match(pays, /Dispositivo que me interesa: iPhone 16 256 GB Negro\nMi iPhone: iPhone 15 Pro\n/)
    assert.match(pays, /Diferencia estimada a pagar: 71 € – 101 €/)
    assert.match(tradeIn({ direction: 'kevphones_pays', differenceMin: -130, differenceMax: -100 }), /Diferencia estimada a mi favor: 100 € – 130 €/)
  })

  it('shows both ends of a range around zero and never promises an even exchange', () => {
    for (const [direction, differenceMin, differenceMax, expected] of [
      ['mixed', -15, 25, 'entre 15 € a mi favor y 25 € a pagar'],
      ['mixed', 0, 30, 'entre 0 € y 30 € a pagar'],
      ['mixed', -30, 0, 'entre 0 € y 30 € a mi favor'],
      ['equal', 0, 0, '0 €']
    ]) {
      const message = tradeIn({ direction, differenceMin, differenceMax })
      assert.ok(message.split('\n').includes(`Diferencia estimada: ${expected}, pendiente de la revisión`), message)
      assert.doesNotMatch(message, /compensad/)
    }
  })

  it('never shows amounts in a manual review and tells what the visitor declared', () => {
    for (const quoteMode of ['sell', 'trade_in']) {
      const message = buildQuoteWhatsAppMessage({ ...base, quoteMode, targetDevice: quoteMode === 'trade_in' ? target : null, result: null, originalParts: false, fullyFunctional: false, blocked: true })
      assert.doesNotMatch(message, /€|Valoración|Diferencia/)
      assert.doesNotMatch(message, /compr|oferta|garantiz|acept|pag(ar|áis)\b/i)
      assert.match(message, /necesita una revisión personal/)
      assert.match(message, /A tener en cuenta: tiene piezas no originales, no funciona correctamente, no está libre de bloqueos/)
    }
    assert.doesNotMatch(buildQuoteWhatsAppMessage({ ...base, result: null }), /A tener en cuenta/)
  })

  it('leaves ids and tokens out even if the source objects contain them', () => {
    const secret = '00000000-0000-4000-8000-000000000001'
    const message = buildQuoteWhatsAppMessage({
      ...base, quoteMode: 'trade_in', modelId: secret,
      targetDevice: { ...target, id: secret, listing_price: 501 },
      result: { ...base.result, handoffToken: secret, direction: 'customer_pays', differenceMin: 71, differenceMax: 101 }
    })
    assert.equal(message.includes(secret), false)
  })

  it('keeps the text intact in the WhatsApp link', () => {
    const message = buildQuoteWhatsAppMessage(base)
    const url = new URL(buildWhatsAppLink('34600000001', message))
    assert.equal(url.origin + url.pathname, 'https://wa.me/34600000001')
    assert.equal(url.searchParams.get('text'), message)
  })
})
