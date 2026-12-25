import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// The project alias, which only TypeScript and Next.js know.
registerHooks({
  resolve: (specifier, context, next) => specifier.startsWith('@/')
    ? next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context)
    : next(specifier, context),
})

const { buildDeviceWhatsappUrl, formatPrice, getDevicePath, getDevicePhotos, getTechnicalSpecs, isDeviceId } =
  await import('../src/lib/catalog/public-device.ts')
const { buildProductJsonLd, getDevicePage } = await import('../src/lib/seo/device-seo.ts')
const { buildPublicMetadata, SITE_URL } = await import('../src/lib/seo/public-seo.ts')

const ID = '11111111-2222-4333-8444-555555555555'
const photo = n => ({ id: `p${n}`, url: `https://x.supabase.co/storage/v1/object/public/device-images/a/${n}.jpg`, position: n })
const make = (changes = {}) => ({
  id: ID, model_id: 'm', storage: '128 GB', color: 'Negro', size: null, connectivity: null, chip: null, memory: null,
  case_type: null, case_material: null, battery_health: 91, battery_cycles: 200, condition: 'good', has_box: true,
  has_cable: false, has_invoice: false, original_parts: true, fully_functional: true, warranty_until: null,
  listing_price: 500, discount_price: null, created_at: '2026-12-01T00:00:00Z', model_name: 'iPhone 15', brand: 'Apple',
  category: 'iphone', supports_battery_health: true, supports_cycles: true, catalog_image_url: null, real_images: [],
  custom_product_type: null, custom_specs: {}, ...changes,
})
const metadata = device => buildPublicMetadata(getDevicePage(device))

describe('device ids', () => {
  test('only the form of the links is accepted', () => {
    assert.ok(isDeviceId(ID))
    for (const id of ['', '1', 'iphone', `${ID} `, `${ID}\n`, ID.slice(1), `{${ID}}`, ID.replaceAll('-', ''), `${ID}'--`, 'ABCDEFAB-2222-4333-8444-555555555555']) {
      assert.equal(isDeviceId(id), false, JSON.stringify(id))
    }
  })
})

describe('metadata of a device', () => {
  test('title, canonical and previews are those of the device', () => {
    const meta = metadata(make())
    assert.equal(meta.title.absolute, 'iPhone 15 128 GB Negro en Gran Canaria | KevPhonesGC')
    assert.equal(meta.alternates.canonical, `/stock/producto/${ID}`)
    assert.equal(meta.openGraph.url, `${SITE_URL}/stock/producto/${ID}`)
    assert.match(meta.openGraph.title, /^iPhone 15 128 GB Negro · 500\s€$/)
    assert.equal(meta.twitter.title, meta.openGraph.title)
    assert.match(meta.description, /^iPhone 15 128 GB Negro por 500\s€\. Buen estado\. Batería al 91%\. Entrega en mano en Gran Canaria\.$/)
  })

  test('the price in force is the discounted one', () => {
    const device = make({ discount_price: 450 })
    assert.match(metadata(device).openGraph.title, /450\s€/)
    assert.doesNotMatch(JSON.stringify([metadata(device), buildProductJsonLd(device)]), /500/)
  })

  test('without a price none is shown, and there is no offer', () => {
    for (const device of [make({ listing_price: 0 }), make({ listing_price: null })]) {
      assert.doesNotMatch(JSON.stringify(metadata(device)), /€|null|undefined/)
      assert.equal(buildProductJsonLd(device), null)
    }
  })

  test('an expired warranty is not announced', () => {
    assert.match(metadata(make({ warranty_until: '2999-01-01' })).description, /Con garantía/)
    assert.doesNotMatch(metadata(make({ warranty_until: '2020-01-01' })).description, /garantía/i)
  })

  test('image: the actual unit, then the catalogue one, then the one of the site', () => {
    const catalog = 'https://x.supabase.co/storage/v1/object/public/model-images/c.png'
    const image = device => metadata(device).openGraph.images[0].url
    const real = image(make({ real_images: [photo(0), photo(1)], catalog_image_url: catalog }))
    assert.ok(real.startsWith(`${SITE_URL}/_next/image?url=`))
    assert.equal(new URL(real).searchParams.get('url'), photo(0).url)
    assert.equal(new URL(image(make({ catalog_image_url: catalog }))).searchParams.get('url'), catalog)
    assert.equal(image(make()), '/opengraph-image')
  })
})

describe('prices', () => {
  test('cents are shown, never rounded, and whole prices have no decimals', () => {
    const text = price => formatPrice(price)?.replace(/\s/g, ' ') ?? null
    assert.equal(text(800), '800 €')
    assert.equal(text(799.99), '799,99 €')
    assert.equal(text(799.5), '799,50 €')
    assert.equal(text(0.99), '0,99 €')
    assert.equal(text(0), null)
    assert.equal(text(null), null)
  })

  test('page, previews and structured data show the same amount', () => {
    for (const [changes, shown, exact] of [
      [{ listing_price: 800 }, '800 €', '800.00'],
      [{ listing_price: 799.99 }, '799,99 €', '799.99'],
      [{ listing_price: 899.9, discount_price: 849.5 }, '849,50 €', '849.50'],
    ]) {
      const device = make(changes)
      const meta = metadata(device)
      const product = buildProductJsonLd(device)
      for (const text of [meta.openGraph.title, meta.twitter.title, meta.description, meta.openGraph.description, product.description]) {
        assert.ok(text.replace(/\s/g, ' ').includes(shown), text)
      }
      assert.equal(product.offers.price, exact)
    }
  })
})

describe('Product structured data', () => {
  test('uses only stored data', () => {
    const product = buildProductJsonLd(make({ real_images: [photo(0), photo(1)] }))
    assert.deepEqual(product.offers, {
      '@type': 'Offer',
      url: `${SITE_URL}${getDevicePath(ID)}`,
      price: '500.00',
      priceCurrency: 'EUR',
      availability: 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/UsedCondition',
      seller: { '@id': `${SITE_URL}/#organization` },
    })
    assert.equal(product.image.length, 2)
    assert.doesNotMatch(JSON.stringify(product), /gtin|mpn|sku|aggregateRating|review|shipping|warranty/i)
  })

  test('only a sealed device is new', () => {
    const condition = value => buildProductJsonLd(make({ condition: value })).offers.itemCondition
    assert.match(condition('sealed'), /NewCondition$/)
    for (const used of ['like_new', 'good', 'marked']) assert.match(condition(used), /UsedCondition$/)
    assert.equal(condition('unknown'), undefined)
  })
})

describe('shared detail', () => {
  test('photos: the actual unit first and none repeated', () => {
    const device = make({ real_images: [photo(0), photo(1), { ...photo(0), id: 'again' }], catalog_image_url: photo(1).url })
    assert.deepEqual(getDevicePhotos(device).map(item => item.id), ['p0', 'p1'])
  })

  test('the WhatsApp message keeps its wording', () => {
    const text = new URL(buildDeviceWhatsappUrl(make({ discount_price: 450 }), '34600000000')).searchParams.get('text')
    assert.equal(text, 'Hola, estoy interesado en este dispositivo de KevPhonesGC:\n\niPhone 15\n128 GB\nNegro\nPrecio: 450 €\n\n¿Sigue disponible?')
  })

  test('custom features of other devices are listed once', () => {
    const rows = getTechnicalSpecs(make({ category: 'other', brand: 'Samsung', custom_specs: { Capacidad: '256 GB', RAM: '8 GB', Vacío: ' ' } }))
    assert.deepEqual(rows.map(row => row.label), ['Marca', 'Ciclos', 'Color', 'Capacidad', 'RAM'])
  })
})
