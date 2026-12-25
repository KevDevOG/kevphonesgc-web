import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEVICE_FORM_OUTDATED_ERROR, DEVICE_SAVE_UNCONFIRMED_ERROR, getDeviceEditError, getDevicePublishError, parseImagePaths
} from '../src/lib/devices/device-edit.ts'

test('an empty list is an answer; a missing or broken one is not', () => {
  assert.deepEqual(parseImagePaths('[]'), [])
  assert.deepEqual(parseImagePaths('["d/a.jpg","d/b.jpg"]'), ['d/a.jpg', 'd/b.jpg'])
  for (const raw of [null, undefined, '', ' ', 'null', '{}', '"d/a.jpg"', '["d/a.jpg"', '[null]', '[1]', '[""]', '["d/a.jpg",[]]', new Blob(['[]'])]) {
    assert.equal(parseImagePaths(raw), null, String(raw))
  }
})

test('errors of the database function have their own message', () => {
  assert.equal(getDeviceEditError({ code: 'P0001', message: 'device_form_outdated' }), DEVICE_FORM_OUTDATED_ERROR)
  assert.match(getDeviceEditError({ code: 'P0001', message: 'device_not_available' }), /vendido/)
  assert.match(getDeviceEditError({ code: 'P0001', message: 'device_published_without_images' }), /al menos una foto/)
})

test('only the IMEI constraint is reported as a repeated IMEI', () => {
  const message = 'duplicate key value violates unique constraint '
  assert.match(getDeviceEditError({ code: '23505', message: `${message}"devices_imei_serial_key"` }), /IMEI/)
  assert.doesNotMatch(getDeviceEditError({ code: '23505', message: `${message}"clients_phone_key"` }), /IMEI/)
})

test('"nothing was saved" is only said when the database answered', () => {
  for (const code of ['P0001', '57014', '23514', 'PGRST202']) {
    assert.match(getDeviceEditError({ code, message: 'x' }), /No se ha guardado ningún cambio/)
  }
  for (const error of [{ message: 'TypeError: fetch failed', code: '' }, { message: '<html>502</html>' }, { message: 'toString' }]) {
    assert.equal(getDeviceEditError(error), DEVICE_SAVE_UNCONFIRMED_ERROR)
  }
})

test('publishing has its own messages', () => {
  assert.match(getDevicePublishError({ code: 'P0001', message: 'device_without_images' }), /al menos una foto/)
  assert.match(getDevicePublishError({ code: 'P0001', message: 'device_not_available' }), /disponible/)
  assert.match(getDevicePublishError({ code: '57014', message: 'x' }), /No se pudo publicar/)
  assert.match(getDevicePublishError({ message: 'TypeError: fetch failed', code: '' }), /No se ha podido confirmar/)
})
