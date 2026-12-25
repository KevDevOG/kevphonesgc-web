// Tests for the sale request follow-up helpers.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { getSaleRequestAge, getOverdueCutoff } from '../src/lib/sale-requests/age.ts'
import { normalizeWhatsAppPhone, buildWhatsAppLink, buildSaleRequestMessage } from '../src/lib/sale-requests/whatsapp.ts'
import { buildConvertedDeviceId } from '../src/lib/sale-requests/device-id.ts'

const NOW = Date.parse('2026-12-24T12:00:00Z')
const HOUR = 3_600_000
const ago = hours => new Date(NOW - hours * HOUR).toISOString()
const age = (status, created, updated = created) =>
  getSaleRequestAge({ status, created_at: ago(created), updated_at: ago(updated) }, NOW)

describe('getSaleRequestAge', () => {
  const cases = [
    [0.5, 'Hace menos de 1 h', false, 'recent'],
    [3, 'Hace 3 h', false, 'recent'],
    [23.9, 'Hace 23 h', false, 'recent'],
    [24, 'Hace 1 día', false, 'recent'],
    [24.1, 'Hace 1 día', true, 'overdue'],
    [6 * 24, 'Hace 6 días', true, 'overdue'],
    [7 * 24, 'Hace 7 días', true, 'old'],
    [45 * 24, 'Hace 45 días', true, 'old'],
  ]
  for (const [hours, label, isOverdue, level] of cases) {
    test(`new request of ${hours} h`, () => assert.deepEqual(age('new', hours), { label, isOverdue, level }))
  }

  test('only new requests can be overdue', () => {
    for (const status of ['in_progress', 'purchased', 'discarded']) {
      assert.equal(age(status, 240).isOverdue, false)
      assert.equal(age(status, 240).level, 'recent')
    }
  })

  test('a request returned to new starts the 24 hours again but keeps its age', () => {
    assert.deepEqual(age('new', 240, 2), { label: 'Hace 10 días', isOverdue: false, level: 'recent' })
  })

  test('the dashboard cutoff matches the list', () => {
    assert.equal(getOverdueCutoff(NOW).toISOString(), ago(24))
  })

  test('future and invalid dates do not break the list', () => {
    assert.equal(age('new', -1).label, 'Hace menos de 1 h')
    assert.equal(getSaleRequestAge({ status: 'new', created_at: 'x', updated_at: 'x' }, NOW), null)
  })
})

describe('normalizeWhatsAppPhone', () => {
  const valid = [
    ['600000001', '34600000001'],
    ['600 00 00 01', '34600000001'],
    ['600-000-001', '34600000001'],
    ['928 000 001', '34928000001'],
    ['+34600000001', '34600000001'],
    ['(+34) 600 000 001', '34600000001'],
    ['0034 600 000 001', '34600000001'],
    ['34600000001', '34600000001'],
    ['+44 7700 900004', '447700900004'],
    ['+44 (0)7700 900004', '447700900004'],
    ['0049 1512 3456789', '4915123456789'],
    ['\u202a+34\u00a0600\u00a0000\u00a0001\u202c', '34600000001'],
  ]
  for (const [input, expected] of valid) {
    test(`"${input}" is ${expected}`, () => assert.equal(normalizeWhatsAppPhone(input), expected))
  }

  const invalid = [null, undefined, '', '   ', '60000', '6000000011', '500000001', '+34 60000', '+34 500000001',
    '447700900004', '+0600000001', '+1234567890123456', '600000001 / 600000002', 'no tengo', '++34600000001', '600000001?text=x']
  for (const input of invalid) {
    test(`${JSON.stringify(input)} gives no link`, () => {
      assert.equal(normalizeWhatsAppPhone(input), null)
      assert.equal(buildWhatsAppLink(input, 'Hola'), null)
    })
  }
})

describe('buildSaleRequestMessage', () => {
  const request = { customer_name: 'Ana Prueba', storage: '256 GB', device_models: { name: 'iPhone 15 Pro' } }

  test('identifies KevPhones, the device and asks if it is available', () => {
    assert.equal(
      buildSaleRequestMessage(request),
      'Hola Ana, te escribo de KevPhones por la solicitud que nos enviaste sobre tu iPhone 15 Pro 256 GB. ¿Sigue disponible?'
    )
  })

  test('works without storage, model or a usable name', () => {
    assert.equal(
      buildSaleRequestMessage({ customer_name: '612', storage: '128 GB', device_models: null }),
      'Hola, te escribo de KevPhones por la solicitud que nos enviaste sobre tu dispositivo. ¿Sigue disponible?'
    )
    assert.match(buildSaleRequestMessage({ ...request, storage: null }), /tu iPhone 15 Pro\. ¿/)
  })

  test('fixes names typed in a single case', () => {
    assert.match(buildSaleRequestMessage({ ...request, customer_name: 'ÁNGELA PRUEBA' }), /^Hola Ángela,/)
    assert.match(buildSaleRequestMessage({ ...request, customer_name: 'iván' }), /^Hola Iván,/)
    assert.match(buildSaleRequestMessage({ ...request, customer_name: 'McKenzie' }), /^Hola McKenzie,/)
  })

  test('the link carries the whole message', () => {
    const message = buildSaleRequestMessage({ ...request, storage: '1 TB & más' })
    const url = new URL(buildWhatsAppLink('600000001', message))
    assert.equal(url.origin + url.pathname, 'https://wa.me/34600000001')
    assert.equal(url.searchParams.get('text'), message)
    assert.equal(buildWhatsAppLink('600000001'), 'https://wa.me/34600000001')
  })
})

describe('buildConvertedDeviceId', () => {
  const id = '5a1e0000-0000-4000-8000-000000000001'
  test('is a valid UUID, stable for one request and different for another', () => {
    assert.match(buildConvertedDeviceId(id), /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.equal(buildConvertedDeviceId(id), buildConvertedDeviceId(id.toUpperCase()))
    assert.notEqual(buildConvertedDeviceId(id), buildConvertedDeviceId(id.replace(/1$/, '2')))
    assert.notEqual(buildConvertedDeviceId(id), id)
  })
})
