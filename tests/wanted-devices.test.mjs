// Tests for the "¿Buscas otro modelo?" request helpers.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { parseBudgetInput } from '../src/lib/wanted-devices/budget.ts'
import { buildWantedRequestId } from '../src/lib/wanted-devices/request-id.ts'

describe('parseBudgetInput', () => {
  const cases = [
    ['800', 800],
    ['800 €', 800],
    ['1200', 1200],
    ['1.200 €', 1200],
    ['1,200', 1200],
    ['1.200,50 €', 1200.5],
    ['1,200.50', 1200.5],
    ['799,99', 799.99],
    ['799.9', 799.9],
    ['12.000', 12000],
  ]
  for (const [input, expected] of cases) {
    test(`"${input}" is ${expected}`, () => assert.equal(parseBudgetInput(input), expected))
  }

  test('empty is null', () => {
    assert.equal(parseBudgetInput(''), null)
    assert.equal(parseBudgetInput('   '), null)
  })

  test('text without a number is NaN, never null', () => {
    assert.ok(Number.isNaN(parseBudgetInput('barato')))
    assert.ok(Number.isNaN(parseBudgetInput('1.2.3,4,5')))
  })
})

describe('buildWantedRequestId', () => {
  const day = new Date('2026-12-24T10:00:00Z')
  const base = ['Ana', '600000000', 'iPhone 15 Pro', null, null, '128 GB', null, 800, null, 'home']

  test('is a valid UUID', () => {
    assert.match(buildWantedRequestId(base, day), /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  test('same content on the same day gives the same id', () => {
    assert.equal(buildWantedRequestId(base, day), buildWantedRequestId([...base], new Date('2026-12-24T23:59:00Z')))
  })

  test('any different field gives a different id', () => {
    const ids = new Set([buildWantedRequestId(base, day)])
    base.forEach((_, i) => {
      const changed = [...base]
      changed[i] = 'otro'
      ids.add(buildWantedRequestId(changed, day))
    })
    assert.equal(ids.size, base.length + 1)
  })

  test('the same request is accepted again another day', () => {
    assert.notEqual(buildWantedRequestId(base, day), buildWantedRequestId(base, new Date('2026-12-25T10:00:00Z')))
  })
})
