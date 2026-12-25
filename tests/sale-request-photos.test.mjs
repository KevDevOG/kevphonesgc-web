import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  getPhotoFileError, getPhotoMimeType, getPhotoPlan, getPhotoTypesError, LEGACY_PHOTO_TYPES, SALE_PHOTO_LABELS
} from '../src/lib/sale-requests/photos.ts'

const used = { deviceCondition: 'good', fullyFunctional: true }
const broken = { deviceCondition: 'marked', fullyFunctional: false }
const sealed = { deviceCondition: 'sealed', fullyFunctional: true }
const MISSING = 'Faltan fotos obligatorias.'
const MIXED = 'Combinación de fotos no válida.'

describe('getPhotoPlan', () => {
  it('asks for the photos of each kind of device', () => {
    assert.deepEqual(getPhotoPlan(used), { required: ['front_off', 'front_on', 'back'], optional: ['right_side', 'left_side', 'top', 'bottom'] })
    assert.deepEqual(getPhotoPlan(broken), { required: ['front_off', 'back'], optional: ['front_on', 'right_side', 'left_side', 'top', 'bottom'] })
    assert.deepEqual(getPhotoPlan(sealed), { required: ['box_front', 'box_back'], optional: [] })
    // A sealed box is never asked to be opened, whatever was answered before
    assert.deepEqual(getPhotoPlan({ ...sealed, fullyFunctional: false }), getPhotoPlan(sealed))
  })

  it('always gives a valid list, with a label for each photo', () => {
    for (const device of [used, broken, sealed]) {
      const { required, optional } = getPhotoPlan(device)
      assert.equal(getPhotoTypesError(device, required), null)
      assert.equal(getPhotoTypesError(device, [...required, ...optional, 'extra', 'extra', 'extra']), null)
      for (const missing of required) assert.equal(getPhotoTypesError(device, required.filter(type => type !== missing)), MISSING)
      for (const type of [...required, ...optional]) assert.ok(SALE_PHOTO_LABELS[type])
    }
  })
})

describe('getPhotoTypesError', () => {
  it('accepts the seven photos of the previous form for any device', () => {
    for (const device of [used, broken, sealed]) {
      assert.equal(getPhotoTypesError(device, LEGACY_PHOTO_TYPES), null)
      assert.equal(getPhotoTypesError(device, LEGACY_PHOTO_TYPES.slice(0, 7)), null)
    }
  })

  it('rejects lists that do not belong to the device', () => {
    assert.equal(getPhotoTypesError(used, ['box_front', 'box_back']), MIXED)
    assert.equal(getPhotoTypesError(sealed, ['front_off', 'front_on', 'back']), MISSING)
    assert.equal(getPhotoTypesError(sealed, ['box_front', 'box_back', 'back']), MIXED)
    assert.equal(getPhotoTypesError(used, []), MISSING)
    assert.equal(getPhotoTypesError(used, ['front_off', 'front_on', 'back', 'back']), 'Foto duplicada.')
    assert.equal(getPhotoTypesError(used, ['front_off', 'front_on', 'back', 'constructor']), 'Tipo de foto no válido.')
    assert.equal(getPhotoTypesError(used, ['front_off', 'front_on', 'back', 'extra', 'extra', 'extra', 'extra']), 'Demasiadas fotos extra.')
  })
})

describe('photo files', () => {
  it('recognises HEIC and HEIF files without a type', () => {
    assert.equal(getPhotoMimeType({ name: 'IMG_1.HEIC', type: '', size: 1 }), 'image/heic')
    assert.equal(getPhotoMimeType({ name: 'IMG_1.heif', type: 'application/octet-stream', size: 1 }), 'image/heif')
    assert.equal(getPhotoMimeType({ name: 'foto.jpg', type: 'image/jpeg', size: 1 }), 'image/jpeg')
  })

  it('rejects other formats, empty files and more than 8 MB', () => {
    const limit = 8 * 1024 * 1024
    assert.match(getPhotoFileError({ name: 'a.pdf', type: 'application/pdf', size: 1 }), /Formato/)
    assert.match(getPhotoFileError({ name: 'a.gif', type: 'image/gif', size: 1 }), /Formato/)
    assert.match(getPhotoFileError({ name: 'a.jpg', type: 'image/jpeg', size: 0 }), /vacío/)
    assert.match(getPhotoFileError({ name: 'a.jpg', type: 'image/jpeg', size: limit + 1 }), /demasiado grande/)
    assert.equal(getPhotoFileError({ name: 'a.jpg', type: 'image/jpeg', size: limit }), null)
  })
})
