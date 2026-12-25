import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  formatPrice, formatRange, getPriceChange, getPriceDifference, getPriceSaveError, getReview, parseIdealPrice,
  PRICES_OUTDATED_ERROR, PRICES_UNCONFIRMED_ERROR
} from '../src/lib/quotes/base-price-review.ts'

const today = '2026-12-25'
const saved = { max_price: 850, active: true, version: 'v1', reviewedOn: null }
const edit = (text, version = 'v1', price = 850) => ({ text, version, price })

test('a typed price is accepted only when it is clear', () => {
  for (const [text, price] of [['850', 850], [' 850,5 ', 850.5], ['850.05', 850.05], ['30', 30], ['10000', 10000]]) assert.equal(parseIdealPrice(text), price, text)
  for (const text of ['', ' ', '29,99', '0', '-50', '10000,01', '1.200', '1,200', '850,', '850,555', '8 50', '1e3', 'abc', 'NaN', 'Infinity', '٨٥٠', '850 €']) assert.equal(parseIdealPrice(text), null, text)
})

test('only what really changes is saved', () => {
  assert.equal(getPriceChange(saved, undefined, today), null)
  assert.equal(getPriceChange(undefined, undefined, today), null)
  for (const same of ['850', '850,0', '850.00', ' 850 ']) assert.equal(getPriceChange(saved, edit(same), today), null, same)
  assert.deepEqual(getPriceChange(saved, edit('860'), today), { type: 'price', price: 860 })
  assert.deepEqual(getPriceChange(saved, { version: 'v1', price: 850 }, today), { type: 'review' })
  assert.deepEqual(getPriceChange(undefined, edit('500', null, null), today), { type: 'new', price: 500 })
  assert.equal(getPriceChange(undefined, edit('', null, null), today), null)
})

test('an empty or wrong price blocks the save instead of being ignored', () => {
  for (const text of ['', '20', '850,']) assert.deepEqual(getPriceChange(saved, edit(text), today), { type: 'invalid' }, text)
  assert.deepEqual(getPriceChange(undefined, edit('abc', null, null), today), { type: 'invalid' })
})

test('an edit made over another version is never saved', () => {
  const newer = { ...saved, max_price: 900, version: 'v2' }
  assert.deepEqual(getPriceChange(newer, edit('860'), today), { type: 'outdated' })
  assert.deepEqual(getPriceChange(newer, { version: 'v1', price: 850 }, today), { type: 'outdated' })
  assert.deepEqual(getPriceChange(newer, edit('500', null, null), today), { type: 'outdated' })
  assert.deepEqual(getPriceChange(undefined, edit('860'), today), { type: 'outdated' })
  // Already saved, for example when the answer was lost
  assert.equal(getPriceChange(newer, edit('900'), today), null)
  assert.equal(getPriceChange({ ...saved, version: 'v2', reviewedOn: today }, { version: 'v1', price: 850 }, today), null)
  assert.deepEqual(getPriceChange({ ...saved, version: 'v2' }, { version: 'v1', price: 850 }, today), { type: 'outdated' })
})

test('a review expires after 30 days, and a missing one is not given a date', () => {
  assert.deepEqual(getReview(null, today), { pending: true, label: 'Sin revisión registrada' })
  assert.deepEqual(getReview('2026-12-25', today), { pending: false, label: 'Revisado el 25 dic 2026' })
  assert.deepEqual(getReview('2026-11-26', today), { pending: false, label: 'Revisado el 26 nov 2026' })
  assert.deepEqual(getReview('2026-11-25', today), { pending: true, label: 'Hace 30 días (25 nov 2026)' })
  assert.equal(getReview('2026-10-20', '2026-11-19').pending, true, 'across the change to winter time')
})

test('amounts, range of 30 € and large changes', () => {
  assert.equal(formatPrice(850), '850 €')
  assert.equal(formatRange(850.5), '820,50–850,50 €')
  assert.equal(formatRange(30), '0–30 €')
  assert.deepEqual(getPriceDifference(800, 850), { label: '+50 € (+6,3 %)', large: false })
  assert.deepEqual(getPriceDifference(850, 680), { label: '-170 € (-20 %)', large: true })
  assert.equal(getPriceDifference(850, 8500).large, true)
})

test('messages: nothing is said to be unsaved without an answer from the database', () => {
  assert.equal(getPriceSaveError({ code: 'P0001', message: 'quote_prices_outdated' }), PRICES_OUTDATED_ERROR)
  assert.match(getPriceSaveError({ code: '57014', message: 'canceling statement' }), /No se ha guardado ninguno/)
  for (const error of [{ code: '', message: 'TypeError: fetch failed' }, { message: 'Bad Gateway' }]) assert.equal(getPriceSaveError(error), PRICES_UNCONFIRMED_ERROR)
  assert.doesNotMatch(getPriceSaveError({ code: 'P0001', message: 'constructor' }), /native code/)
})
