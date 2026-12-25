import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { getCanaryDay, getReservation } from '../src/lib/devices/reservation.ts'
import { getDevicePublishError, getDeviceStockError, STOCK_CHANGE_UNCONFIRMED_ERROR } from '../src/lib/devices/device-edit.ts'

const reserved = (reserved_until = null, reservation_note = null) => ({ reserved_at: '2026-12-20T10:00:00Z', reserved_until, reservation_note })

test('a device without reserved_at is not reserved', () => {
  assert.equal(getReservation({}), null)
  assert.equal(getReservation({ reserved_at: null, reserved_until: '2026-12-01', reservation_note: 'x' }), null)
})

test('without a date it never expires', () => {
  assert.deepEqual(getReservation(reserved(), new Date('2036-01-01')), { expired: false, status: 'Reservado', period: 'Sin fecha de vencimiento', note: null })
})

test('the last day is still valid and it expires at midnight in the Canary Islands', () => {
  const device = reserved('2026-12-25', 'Para Ana')
  assert.deepEqual(getReservation(device, new Date('2026-12-25T23:59:59Z')), { expired: false, status: 'Reservado', period: 'Hasta el 25 dic 2026', note: 'Para Ana' })
  assert.deepEqual(getReservation(device, new Date('2026-12-26T00:00:00Z')), { expired: true, status: 'Reserva vencida', period: 'Venció el 25 dic 2026', note: 'Para Ana' })
  // In summer the Canary Islands are one hour ahead of UTC
  assert.equal(getReservation(reserved('2026-07-10'), new Date('2026-07-10T22:59:59Z')).expired, false)
  assert.equal(getReservation(reserved('2026-07-10'), new Date('2026-07-10T23:00:00Z')).expired, true)
  assert.equal(getCanaryDay(new Date('2026-07-10T23:00:00Z')), '2026-07-11')
})

test('the time zone of the computer does not change the day, the expiry or the text', () => {
  const script = `
    import { getCanaryDay, getReservation } from ${JSON.stringify(new URL('../src/lib/devices/reservation.ts', import.meta.url).href)}
    const at = iso => getReservation({ reserved_at: 'x', reserved_until: '2026-12-25' }, new Date(iso))
    console.log(JSON.stringify([getCanaryDay(new Date('2026-12-25T23:30:00Z')), at('2026-12-25T23:59:59Z'), at('2026-12-26T00:00:00Z')]))`
  const run = TZ => execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ } }).toString()
  const expected = JSON.stringify(['2026-12-25',
    { expired: false, status: 'Reservado', period: 'Hasta el 25 dic 2026', note: null },
    { expired: true, status: 'Reserva vencida', period: 'Venció el 25 dic 2026', note: null }]) + '\n'
  for (const zone of ['Atlantic/Canary', 'UTC', 'Europe/Madrid', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/Los_Angeles']) {
    assert.equal(run(zone), expected, zone)
  }
})

test('messages: known errors, no answer and unknown errors', () => {
  assert.match(getDevicePublishError({ code: 'P0001', message: 'device_reserved' }), /Libera la reserva/)
  assert.match(getDeviceStockError({ code: 'P0001', message: 'device_already_reserved' }), /ya está reservado/)
  assert.match(getDeviceStockError({ code: 'P0001', message: 'device_without_images' }), /reserva sigue activa/)
  assert.equal(getDeviceStockError({ message: 'fetch failed' }), STOCK_CHANGE_UNCONFIRMED_ERROR)
  assert.equal(getDeviceStockError({ code: '', message: 'toString' }), STOCK_CHANGE_UNCONFIRMED_ERROR)
  assert.equal(getDeviceStockError({ code: '57014', message: 'timeout' }), 'No se pudo completar el cambio. Inténtalo de nuevo.')
})
