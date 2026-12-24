// Tests for the MacBook chip / memory / storage validation used when creating and editing devices.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  COMPATIBILITY_UNAVAILABLE_ERROR,
  getMacbookConfigError,
} from '../src/lib/devices/macbook-compatibility.ts'

const rows = [
  { child_variant_type: 'memory', child_value: '8 GB' },
  { child_variant_type: 'memory', child_value: '16 GB' },
  { child_variant_type: 'storage', child_value: '256 GB' },
  { child_variant_type: 'storage', child_value: '512 GB' },
]

const config = (memory, storage, chip = 'M2') => ({ chip, memory, storage })

describe('getMacbookConfigError', () => {
  test('accepts a compatible configuration', () => {
    assert.equal(getMacbookConfigError(config('16 GB', '512 GB'), rows), null)
  })

  test('rejects incompatible memory and storage', () => {
    assert.match(getMacbookConfigError(config('128 GB', '512 GB'), rows), /memoria.*no es compatible/)
    assert.match(getMacbookConfigError(config('16 GB', '8 TB'), rows), /capacidad.*no es compatible/)
  })

  test('does not mix memory and storage values', () => {
    assert.match(getMacbookConfigError(config('256 GB', '512 GB'), rows), /memoria.*no es compatible/)
  })

  test('always requires memory', () => {
    for (const memory of [null, '']) {
      for (const storage of ['512 GB', '8 TB', null]) {
        assert.match(getMacbookConfigError(config(memory, storage), rows), /Selecciona la memoria/)
      }
    }
  })

  test('always requires storage', () => {
    for (const storage of [null, '']) {
      assert.match(getMacbookConfigError(config('16 GB', storage), rows), /Selecciona la capacidad/)
    }
  })

  test('partial compatibilities mean the check could not be done', () => {
    const onlyMemory = rows.filter(r => r.child_variant_type === 'memory')
    const onlyStorage = rows.filter(r => r.child_variant_type === 'storage')
    const unrelated = [{ child_variant_type: 'color', child_value: 'Plata' }]

    for (const partial of [onlyMemory, onlyStorage, unrelated]) {
      for (const [memory, storage] of [
        ['16 GB', '512 GB'],
        ['16 GB', null],
        [null, '512 GB'],
        ['128 GB', '8 TB'],
        [null, null],
      ]) {
        assert.equal(
          getMacbookConfigError(config(memory, storage), partial),
          COMPATIBILITY_UNAVAILABLE_ERROR
        )
      }
    }
  })

  test('always requires the chip, whatever else is sent', () => {
    for (const chip of [null, '']) {
      for (const [memory, storage] of [['16 GB', '512 GB'], ['128 GB', '8 TB'], [null, null]]) {
        for (const available of [rows, [], null]) {
          assert.match(getMacbookConfigError(config(memory, storage, chip), available), /Selecciona el procesador/)
        }
      }
    }
  })

  test('a failed or empty query is never reported as incompatible', () => {
    for (const failed of [null, undefined, []]) {
      for (const [memory, storage] of [['16 GB', '512 GB'], [null, null]]) {
        const message = getMacbookConfigError(config(memory, storage), failed)
        assert.equal(message, COMPATIBILITY_UNAVAILABLE_ERROR)
        assert.doesNotMatch(message, /compatible/)
      }
    }
  })
})
