// Tests for the Meta Commerce Manager CSV feed.
// Run with: npm test  (Node's built-in test runner + native TypeScript type stripping)
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  META_FEED_COLUMNS,
  assessSkippedItems,
  buildMetaFeedItems,
  decideFeed,
  isSafeSpecValue,
  parseCustomSpecs,
  escapeCsvField,
  isUsableImageUrl,
  mapCondition,
  mapSoldInventoryRow,
  parsePrice,
  resolvePrice,
  serializeMetaFeedCsv,
} from '../src/lib/meta-feed/meta-catalog-feed.ts'
import {
  checkFeedAuth,
  parseBasicAuthorization,
  resolveFeedAuthConfig,
} from '../src/lib/meta-feed/feed-auth.ts'

const SITE = 'https://kevphones.es'
const NOW = new Date('2026-12-13T12:00:00Z')
const ID_A = '0b6f2a52-6f8e-4b8e-9d55-1c2a3b4c5d01'
const ID_B = '0b6f2a52-6f8e-4b8e-9d55-1c2a3b4c5d02'
const MODEL = '11111111-2222-4333-8444-555555555555'

function device(overrides = {}) {
  return {
    device_id: ID_A,
    model_id: MODEL,
    category: 'iphone',
    brand: 'Apple',
    model_name: 'iPhone 15 Pro',
    supports_battery_health: true,
    supports_cycles: false,
    storage: '256GB',
    color: 'Titanio natural',
    size: null,
    connectivity: null,
    chip: null,
    memory: null,
    case_type: null,
    case_material: null,
    battery_health: 91,
    battery_cycles: 210,
    condition: 'like_new',
    has_box: true,
    has_cable: false,
    has_invoice: true,
    original_parts: true,
    fully_functional: true,
    warranty_until: null,
    listing_price: 799,
    discount_price: null,
    created_at: '2026-12-01T10:00:00Z',
    custom_product_type: null,
    custom_specs: {},
    ...overrides,
  }
}

function images({ device = {}, catalog = {} } = {}) {
  return {
    deviceImages: new Map(Object.entries(device)),
    catalogImages: new Map(Object.entries(catalog)),
  }
}

const DEFAULT_IMAGES = images({
  device: {
    [ID_A]: ['https://cdn.example.com/a-1.jpg', 'https://cdn.example.com/a-2.jpg'],
    [ID_B]: ['https://cdn.example.com/b-1.jpg'],
  },
  catalog: { [`${MODEL}|__default__`]: 'https://cdn.example.com/model.jpg' },
})

function build(rows, imgs = DEFAULT_IMAGES, sold = []) {
  return buildMetaFeedItems(rows, imgs, { siteUrl: SITE, now: NOW }, sold)
}

/** Minimal RFC 4180 parser used to verify the generated CSV round-trips. */
function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (inQuotes) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (char === '"') inQuotes = false
      else field += char
    } else if (char === '"') inQuotes = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\r' && text[i + 1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++ }
    else field += char
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row) }
  const [header, ...data] = rows
  return data.map(values => Object.fromEntries(header.map((key, index) => [key, values[index]])))
}

const basic = (user, pass) => `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`

describe('Meta feed — acceptance criteria', () => {
  test('a newly published device appears in the feed with its persistent public id', () => {
    assert.equal(build([]).items.length, 0)

    const after = build([device()])
    assert.equal(after.items.length, 1)
    const item = after.items[0]
    assert.equal(item.id, ID_A)
    assert.equal(item.availability, 'in stock')
    assert.equal(item.link, `${SITE}/stock?producto=${ID_A}`)
    assert.equal(item.title, 'iPhone 15 Pro 256GB Titanio natural · Seminuevo')
    assert.equal(item.brand, 'Apple')
    assert.equal(item.color, 'Titanio natural')
    assert.equal(item.image_link, 'https://cdn.example.com/a-1.jpg')
    assert.equal(item.additional_image_link, 'https://cdn.example.com/a-2.jpg,https://cdn.example.com/model.jpg')
    assert.match(item.description, /Salud de batería: 91%/)
    assert.match(item.description, /Almacenamiento: 256GB/)
    assert.match(item.description, /Incluye caja, factura/)
  })

  test('a price change is reflected and the id stays the same', () => {
    const first = build([device({ listing_price: 799 })]).items[0]
    const updated = build([device({ listing_price: '749.90' })]).items[0]
    assert.equal(first.price, '799.00 EUR')
    assert.equal(updated.price, '749.90 EUR')
    assert.equal(updated.id, first.id)
  })

  test('a sale keeps the unit as "out of stock" (same id) instead of available', () => {
    const before = build([device(), device({ device_id: ID_B })])
    assert.deepEqual(before.items.map(i => [i.id, i.availability]), [[ID_A, 'in stock'], [ID_B, 'in stock']])

    // After the sale, public_stock no longer returns A; the server-side query returns it as recently sold.
    const after = build([device({ device_id: ID_B })], DEFAULT_IMAGES, [device()])
    const byId = Object.fromEntries(after.items.map(i => [i.id, i]))
    assert.equal(byId[ID_A].availability, 'out of stock')
    assert.equal(byId[ID_B].availability, 'in stock')
    assert.match(byId[ID_A].description, /^Vendido: esta unidad ya no está disponible/)
    assert.ok(!byId[ID_A].description.includes('Consulta por WhatsApp'))
  })

  test('a unit cannot be both in stock and out of stock; available always wins', () => {
    const result = build([device()], DEFAULT_IMAGES, [device()])
    assert.equal(result.items.length, 1)
    assert.equal(result.items[0].availability, 'in stock')
  })

  test('duplicate rows never produce duplicated products', () => {
    const result = build([device(), device(), device({ device_id: ID_A.toUpperCase() })], DEFAULT_IMAGES, [device()])
    assert.equal(result.items.length, 1)
    const ids = parseCsv(serializeMetaFeedCsv(result.items)).map(row => row.id)
    assert.equal(new Set(ids).size, ids.length)
  })

  test('private fields are never exported, even if present in the source row', () => {
    const leaky = device({
      purchase_price: 123.45,
      imei_serial: '356789104567890',
      serial_number: 'F2LXK9ABCDEF',
      internal_notes: 'Comprado a Juan Pérez, margen alto',
      seller_client_id: '99999999-8888-4777-8666-555555555555',
      purchase_location: 'Calle Secreta 1',
      client_name: 'Juan Pérez',
      client_phone: '+34600111222',
      profit: 300,
    })
    const csv = serializeMetaFeedCsv(build([leaky], DEFAULT_IMAGES, [{ ...leaky, device_id: ID_B }]).items)
    for (const secret of ['123.45', '356789104567890', 'F2LXK9ABCDEF', 'Juan', 'margen', '99999999-8888', 'Calle Secreta', '+34600111222']) {
      assert.ok(!csv.includes(secret), `CSV must not contain ${secret}`)
    }
    const [header] = csv.split('\r\n')
    assert.equal(header, META_FEED_COLUMNS.join(','))
    assert.deepEqual(Object.keys(build([leaky]).items[0]).sort(), [...META_FEED_COLUMNS].sort())
  })

  test('sold rows from the devices table are mapped without private columns', () => {
    const mapped = mapSoldInventoryRow({
      id: ID_A,
      model_id: MODEL,
      storage: '256GB', color: 'Negro', size: null, connectivity: null, chip: null, memory: null,
      case_type: null, case_material: null, battery_health: 88, battery_cycles: null,
      condition: 'good', has_box: false, has_cable: false, has_invoice: false,
      original_parts: true, fully_functional: true, warranty_until: null,
      listing_price: '500.00', discount_price: null, created_at: '2026-11-01T00:00:00Z',
      custom_product_type: null, custom_specs: {},
      purchase_price: 300, imei_serial: '356789104567890', internal_notes: 'privado',
      device_models: { category: 'iphone', brand: 'Apple', name: 'iPhone 14', supports_battery_health: true, supports_cycles: false },
    })
    assert.equal(mapped.device_id, ID_A)
    assert.equal(mapped.model_name, 'iPhone 14')
    assert.ok(!('purchase_price' in mapped))
    assert.ok(!('imei_serial' in mapped))
    assert.ok(!('internal_notes' in mapped))
    assert.equal(mapSoldInventoryRow({ id: ID_A, device_models: null }), null)
  })
})

describe('Meta feed — prices and discounts', () => {
  test('a discount is published as the current price and explained in the description', () => {
    const item = build([device({ listing_price: 799, discount_price: 749 })]).items[0]
    assert.equal(item.price, '749.00 EUR')
    assert.match(item.description, /Precio rebajado: antes 799 €, ahora 749 €/)
    assert.ok(!('sale_price' in item))
    assert.ok(!META_FEED_COLUMNS.includes('sale_price'))
  })

  test('removing a discount restores the regular price on the same product', () => {
    const discounted = build([device({ listing_price: 799, discount_price: 749 })]).items[0]
    const restored = build([device({ listing_price: 799, discount_price: null })]).items[0]
    assert.equal(discounted.id, restored.id)
    assert.equal(restored.price, '799.00 EUR')
    assert.ok(!restored.description.includes('rebajado'))
  })

  test('a discount that is not lower than the listing price is just the price', () => {
    assert.deepEqual(resolvePrice({ listing_price: 700, discount_price: 720 }), { current: 720, previous: null })
    const item = build([device({ listing_price: 700, discount_price: 720 })]).items[0]
    assert.equal(item.price, '720.00 EUR')
    assert.ok(!item.description.includes('rebajado'))
  })

  test('parsePrice handles PostgREST numeric strings and rejects invalid values', () => {
    assert.equal(parsePrice('649.5'), 649.5)
    assert.equal(parsePrice(649), 649)
    assert.equal(parsePrice('abc'), null)
    assert.equal(parsePrice(-5), null)
    assert.equal(parsePrice(null), null)
  })
})

describe('Meta feed — condition, images and content', () => {
  test('sealed devices are new; every other grade is used', () => {
    assert.equal(mapCondition('sealed'), 'new')
    for (const grade of ['like_new', 'good', 'marked']) assert.equal(mapCondition(grade), 'used')

    const sealed = build([device({ condition: 'sealed' })]).items[0]
    assert.equal(sealed.condition, 'new')
    assert.match(sealed.title, /Nuevo precintado$/)
    assert.equal(sealed.custom_label_3, 'Nuevo')

    const used = build([device({ condition: 'marked' })]).items[0]
    assert.equal(used.condition, 'used')
    assert.equal(used.custom_label_2, 'Con marcas')
    assert.equal(used.custom_label_3, 'Usado')
  })

  test('battery health is only shown for models that support it', () => {
    const noBattery = build([device({ supports_battery_health: false })]).items[0]
    assert.ok(!noBattery.description.includes('batería'))
    assert.equal(noBattery.custom_label_1, '')
    assert.equal(build([device()]).items[0].custom_label_1, 'Batería 91%')
  })

  test('active warranty is mentioned, expired warranty is not', () => {
    assert.match(build([device({ warranty_until: '2027-03-01' })]).items[0].description, /Garantía oficial hasta 2027-03-01/)
    assert.ok(!build([device({ warranty_until: '2025-01-01' })]).items[0].description.includes('Garantía'))
  })

  test('catalog image is used when there are no real photos (colour first, then default)', () => {
    const imgs = images({
      catalog: {
        [`${MODEL}|Titanio natural`]: 'https://cdn.example.com/model-natural.jpg',
        [`${MODEL}|__default__`]: 'https://cdn.example.com/model.jpg',
      },
    })
    const item = build([device()], imgs).items[0]
    assert.equal(item.image_link, 'https://cdn.example.com/model-natural.jpg')
    assert.equal(item.additional_image_link, '')
  })

  test('HEIC/HEIF photos and non-public URLs are never sent to Meta', () => {
    assert.equal(isUsableImageUrl('https://x.supabase.co/storage/v1/object/public/device-images/a/1.HEIC'), false)
    assert.equal(isUsableImageUrl('https://x.supabase.co/storage/v1/object/public/device-images/a/1.heif'), false)
    assert.equal(isUsableImageUrl('https://user:pass@cdn.example.com/a.jpg'), false)
    assert.equal(isUsableImageUrl('ftp://cdn.example.com/a.jpg'), false)
    assert.equal(isUsableImageUrl('https://cdn.example.com/a b.jpg'), false)
    assert.equal(isUsableImageUrl('https://x.supabase.co/storage/v1/object/public/device-images/a/1.webp'), true)

    const imgs = images({
      device: { [ID_A]: ['https://cdn.example.com/a-1.heic', 'https://cdn.example.com/a-2.jpg'] },
    })
    const item = build([device()], imgs).items[0]
    assert.equal(item.image_link, 'https://cdn.example.com/a-2.jpg')
  })

  test('devices without price, image or brand are skipped (Meta would reject them)', () => {
    assert.deepEqual(build([device()], images()).skipped, [{ id: ID_A, reason: 'missing_image', availability: 'in stock' }])
    assert.deepEqual(build([], images(), [device()]).skipped, [{ id: ID_A, reason: 'missing_image', availability: 'out of stock' }])
    assert.equal(build([device({ listing_price: null, discount_price: null })]).skipped[0].reason, 'missing_price')
    assert.equal(build([device({ listing_price: 0 })]).skipped[0].reason, 'missing_price')
    assert.equal(build([device({ brand: '  ' })]).skipped[0].reason, 'missing_brand')
    assert.equal(build([device({ device_id: 'not-a-uuid' })]).skipped[0].reason, 'invalid_id')
  })

  test('"other" category devices include brand and public custom specs', () => {
    const item = build([device({
      category: 'other',
      brand: 'Samsung',
      model_name: 'Galaxy S24',
      custom_product_type: 'android_phone',
      supports_battery_health: false,
      custom_specs: { RAM: '8GB', Pantalla: '6,2"' },
    })]).items[0]
    assert.match(item.title, /^Samsung Galaxy S24 256GB/)
    assert.equal(item.product_type, 'Móviles > Android')
    assert.match(item.description, /RAM: 8GB/)
  })

  test('custom_specs: only known hardware keys with safe values reach Meta', () => {
    const specs = {
      RAM: '16GB',
      'Procesador': 'Intel i7-12700H',
      'Gráfica': 'RTX 3060',
      'Tamaño de pantalla': '15,6"',
      'IMEI': '356789104567890',
      'Nº serie': 'F2LXK9ABCDEF',
      'Precio compra': '300',
      'Cliente': 'Juan Pérez',
      'Notas internas': 'pantalla cambiada, margen 120',
      'Proveedor': 'Wallapop',
      'Color': 'Llamar al 600111222',
      'Batería': 'contacto@example.com',
      'Almacenamiento': '1TB (costó 80 €)',
      'Placa base': 'https://intranet/ficha',
    }
    assert.deepEqual(parseCustomSpecs(specs), {
      RAM: '16GB',
      'Procesador': 'Intel i7-12700H',
      'Gráfica': 'RTX 3060',
      'Tamaño de pantalla': '15,6"',
    })
    assert.deepEqual(parseCustomSpecs(JSON.stringify({ imei: '1', ram: '8GB' })), { ram: '8GB' })

    const csv = serializeMetaFeedCsv(build([device({ category: 'other', brand: 'Lenovo', model_name: 'Legion 5', custom_specs: specs })]).items)
    for (const secret of ['356789104567890', 'F2LXK9ABCDEF', 'Precio compra', 'Juan', 'margen', 'Wallapop', '600111222', 'contacto@', 'costó', 'intranet']) {
      assert.ok(!csv.includes(secret), `CSV must not contain ${secret}`)
    }
    assert.ok(csv.includes('Intel i7-12700H'))
  })

  test('isSafeSpecValue rejects identifiers, contacts, links and money', () => {
    for (const ok of ['8GB', '1920x1080', '6000 mAh', 'M2 Pro', '15,6"', 'Wi-Fi + Cellular']) assert.equal(isSafeSpecValue(ok), true, ok)
    for (const bad of ['356789104567890', '35 678910 4567890', '600 11 12 22', 'a@b.es', 'www.x.com', '300 €', '300 euros', '']) {
      assert.equal(isSafeSpecValue(bad), false, bad)
    }
  })
})

describe('Meta feed — CSV format', () => {
  test('escapes commas, quotes and line breaks and round-trips', () => {
    assert.equal(escapeCsvField('a,b'), '"a,b"')
    assert.equal(escapeCsvField('6,1" pulgadas'), '"6,1"" pulgadas"')
    assert.equal(escapeCsvField('plain'), 'plain')

    const tricky = device({ color: 'Azul, "Sierra"\nedición' })
    const [row] = parseCsv(serializeMetaFeedCsv(build([tricky]).items))
    assert.equal(row.color, 'Azul, "Sierra" edición')
    assert.equal(row.id, ID_A)
    assert.equal(row.price, '799.00 EUR')
  })

  test('uses CRLF line endings and a fixed header', () => {
    assert.equal(serializeMetaFeedCsv([]), `${META_FEED_COLUMNS.join(',')}\r\n`)
  })
})

describe('Meta feed — empty inventory vs failures', () => {
  test('legitimately empty inventory (verified) is served', () => {
    assert.deepEqual(decideFeed({ publicRowCount: 0, verifiedAvailableCount: 0 }), { serve: true, emptyInventory: true })
  })

  test('when the last unit is sold, it is published as out of stock (never left as available)', () => {
    const decision = decideFeed({ publicRowCount: 0, verifiedAvailableCount: 0 })
    assert.equal(decision.serve, true)
    const result = build([], DEFAULT_IMAGES, [device()])
    assert.deepEqual(result.items.map(i => [i.id, i.availability]), [[ID_A, 'out of stock']])
  })

  test('the public view returning fewer units than the inventory is an incomplete answer', () => {
    assert.deepEqual(decideFeed({ publicRowCount: 0, verifiedAvailableCount: 4 }), { serve: false, reason: 'incomplete_public_view' })
    assert.deepEqual(decideFeed({ publicRowCount: 3, verifiedAvailableCount: 4 }), { serve: false, reason: 'incomplete_public_view' })
  })

  test('a newer unit appearing between queries (race) is tolerated', () => {
    assert.deepEqual(decideFeed({ publicRowCount: 5, verifiedAvailableCount: 4 }), { serve: true, emptyInventory: false })
  })
})

describe('Meta feed — skipped units never cause a mass withdrawal', () => {
  const skips = (n, availability = 'in stock') =>
    Array.from({ length: n }, (_, i) => ({ id: `id-${i}`, reason: 'missing_image', availability }))

  test('a few skipped units are tolerated (normal day-to-day)', () => {
    assert.deepEqual(assessSkippedItems(10, skips(3)), { serve: true })
    assert.deepEqual(assessSkippedItems(40, skips(10)), { serve: true })
    assert.deepEqual(assessSkippedItems(0, []), { serve: true })
  })

  test('more than max(3, 25 %) skipped available units → refused', () => {
    assert.equal(assessSkippedItems(10, skips(4)).serve, false)
    assert.equal(assessSkippedItems(40, skips(11)).serve, false)
    assert.deepEqual(assessSkippedItems(40, skips(11)), { serve: false, reason: 'too_many_skipped', skippedInStock: 11, limit: 10 })
  })

  test('every available unit skipped → refused, even in a tiny catalogue', () => {
    assert.equal(assessSkippedItems(1, skips(1)).serve, false)
    assert.equal(assessSkippedItems(2, skips(2)).serve, false)
    assert.equal(assessSkippedItems(3, skips(3)).serve, false)
    assert.equal(assessSkippedItems(2, skips(1)).serve, true)
  })

  test('skipped sold units do not count (they are already unavailable)', () => {
    assert.deepEqual(assessSkippedItems(2, skips(20, 'out of stock')), { serve: true })
  })

  test('the threshold is computed from the real build result', () => {
    const rows = [device(), device({ device_id: ID_B })]
    const { skipped } = build(rows, images())
    assert.equal(skipped.length, 2)
    assert.equal(assessSkippedItems(rows.length, skipped).serve, false)
  })
})

describe('Meta feed — HTTP Basic auth', () => {
  const STRONG = 'p4ss:with:colons-and-length'

  test('BOTH credentials missing → never open: misconfigured (fail closed), with or without a header', () => {
    for (const [user, pass] of [[undefined, undefined], ['', ''], ['   ', '']]) {
      const config = resolveFeedAuthConfig(user, pass)
      assert.equal(config.mode, 'misconfigured')
      assert.equal(checkFeedAuth(config, null), 'misconfigured')
      assert.equal(checkFeedAuth(config, basic('', '')), 'misconfigured')
      assert.equal(checkFeedAuth(config, basic('anyone', 'anything-long-enough')), 'misconfigured')
    }
  })

  test('only one variable, a ":" in the username or a short password → misconfigured (fail closed)', () => {
    assert.equal(resolveFeedAuthConfig('meta', undefined).mode, 'misconfigured')
    assert.equal(resolveFeedAuthConfig(undefined, STRONG).mode, 'misconfigured')
    assert.equal(resolveFeedAuthConfig('me:ta', STRONG).mode, 'misconfigured')
    assert.equal(resolveFeedAuthConfig('meta', 'short-pass').mode, 'misconfigured')
    assert.equal(checkFeedAuth({ mode: 'misconfigured' }, basic('meta', STRONG)), 'misconfigured')
  })

  test('correct credentials are accepted; anything else is rejected', () => {
    const config = resolveFeedAuthConfig('meta', STRONG)
    assert.equal(config.mode, 'basic')
    assert.equal(checkFeedAuth(config, basic('meta', STRONG)), 'allowed')
    assert.equal(checkFeedAuth(config, basic('meta', 'wrong')), 'unauthorized')
    assert.equal(checkFeedAuth(config, basic('other', STRONG)), 'unauthorized')
    assert.equal(checkFeedAuth(config, null), 'unauthorized')
    assert.equal(checkFeedAuth(config, 'Bearer abc'), 'unauthorized')
    assert.equal(checkFeedAuth(config, 'Basic !!!'), 'unauthorized')
  })

  test('parses the Authorization header without exposing anything else', () => {
    assert.deepEqual(parseBasicAuthorization(basic('meta', 'a:b')), { username: 'meta', password: 'a:b' })
    assert.equal(parseBasicAuthorization(`Basic ${Buffer.from('nocolon').toString('base64')}`), null)
  })
})
