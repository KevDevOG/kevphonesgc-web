import { test, describe, mock, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import sharp from 'sharp'

// The project alias and relative imports without extension, which only TypeScript and Next.js know.
registerHooks({
  resolve: (specifier, context, next) => specifier.startsWith('@/')
    ? next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context)
    : specifier === './public-image-paths' ? next(`${specifier}.ts`, context) : next(specifier, context),
})

const { detectImageType, findExtraData } = await import('../src/lib/images/image-metadata.ts')
const { IMAGE_DIMENSIONS_ERROR, PublicImageError, processPublicImage, processPublicImageInTurn } = await import('../src/lib/images/process-public-image.ts')
const { getUploadPlace, getUploadUrl } = await import('../src/lib/images/public-image-paths.ts')
const { uploadPublicImages } = await import('../src/lib/images/upload-public-images.ts')
const { IMAGES_NOT_CHECKED_ERROR, IMAGES_NOT_SAFE_ERROR, checkNewImages } = await import('../src/lib/images/check-new-images.ts')

// Invented data: a point in the sea and a person who does not exist
const EXIF = {
  IFD0: { Make: 'Marca', Model: 'Modelo de prueba', Artist: 'Persona Inventada' },
  IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '0/1 0/1 0/1', GPSLongitudeRef: 'W', GPSLongitude: '0/1 0/1 0/1' },
}
const XMP = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Persona Inventada</dc:creator></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
const PRIVATE_TEXTS = ['Persona Inventada', 'Modelo de prueba', 'Exif', 'xmpmeta', 'Photoshop']

/** Red on the left half, blue on the right one, so a wrong rotation is noticed. */
const drawing = (width, height, background = { r: 0, g: 0, b: 255, alpha: 1 }) => sharp({ create: { width, height, channels: 4, background } })
  .composite([{ input: { create: { width: width / 2, height, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }, left: 0, top: 0 }])

const withPrivateData = image => image.withExif(EXIF).withXmp(XMP)

/** Adds an application segment right after the start of a JPEG. */
function addJpegSegment(jpeg, marker, content) {
  const header = Buffer.from([0xff, marker, (content.length + 2) >> 8, (content.length + 2) & 0xff])
  return Buffer.concat([jpeg.subarray(0, 2), header, content, jpeg.subarray(2)])
}

async function colorAt(data, x, y) {
  const { data: pixels, info } = await sharp(data).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const at = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 4
  const [r, g, b, alpha] = pixels.subarray(at, at + 4)
  return alpha < 128 ? 'transparent' : r > 200 && b < 60 ? 'red' : b > 200 && r < 60 ? 'blue' : `${r},${g},${b}`
}

function assertClean(data) {
  assert.deepEqual(findExtraData(data), [])
  for (const text of PRIVATE_TEXTS) assert.equal(data.includes(text), false, text)
}

describe('memory of the server', () => {
  test('a small file that is huge once open is rejected', async () => {
    const flat = await sharp({ create: { width: 7200, height: 7200, channels: 3, background: '#fff' } }).png().toBuffer()
    assert.ok(flat.length < 1_000_000)
    await assert.rejects(processPublicImage(flat), { message: IMAGE_DIMENSIONS_ERROR })
  })

  test('images are processed one at a time, and one that fails does not stop the next ones', async () => {
    const valid = await drawing(800, 400).jpeg().toBuffer()
    const finished = []
    const results = await Promise.allSettled([valid, Buffer.from('no es una imagen'), valid].map((input, index) =>
      processPublicImageInTurn(input).finally(() => finished.push(index))))
    assert.deepEqual(finished, [0, 1, 2])
    assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected', 'fulfilled'])
  })
})

describe('metadata of an image', () => {
  test('finds every kind in JPEG, PNG and WebP', async () => {
    for (const format of ['jpeg', 'png', 'webp']) {
      const found = findExtraData(await withPrivateData(drawing(40, 20)).toFormat(format).toBuffer())
      assert.ok(found.includes('EXIF'), `${format}: ${found}`)
      assert.ok(found.includes('XMP') || found.includes('PNG zTXt'), `${format}: ${found}`)
      assert.deepEqual(findExtraData(await drawing(40, 20).toFormat(format).toBuffer()), [], format)
    }
  })

  test('finds IPTC, comments, formats it does not know and data after the image', async () => {
    const jpeg = await drawing(40, 20).jpeg().toBuffer()
    assert.deepEqual(findExtraData(addJpegSegment(jpeg, 0xed, Buffer.from('Photoshop 3.0\0'))), ['IPTC'])
    assert.deepEqual(findExtraData(addJpegSegment(jpeg, 0xfe, Buffer.from('texto'))), ['comentario'])
    assert.deepEqual(findExtraData(addJpegSegment(jpeg, 0xe9, Buffer.from('nuevo'))), ['APP9'])
    assert.deepEqual(findExtraData(Buffer.concat([jpeg, jpeg])), ['datos tras la imagen'])
    assert.deepEqual(findExtraData(jpeg.subarray(0, -20)), ['archivo incompleto'])
  })

  test('never says that an unreadable file is clean', () => {
    for (const file of [Buffer.alloc(0), Buffer.from('no es una imagen'), Buffer.from('....ftypheic........')]) {
      assert.notDeepEqual(findExtraData(file), [])
    }
  })
})

describe('processing', () => {
  test('removes everything from JPEG, PNG and WebP', async () => {
    for (const format of ['jpeg', 'png', 'webp']) {
      const original = await withPrivateData(drawing(400, 200)).toFormat(format).toBuffer()
      const image = await processPublicImage(original)
      assertClean(image.data)
      assert.deepEqual([image.width, image.height, image.contentType, image.extension], [400, 200, 'image/jpeg', 'jpg'])
      assert.equal(detectImageType(image.data), 'jpeg')
    }
    const iptc = addJpegSegment(await drawing(400, 200).jpeg().toBuffer(), 0xed, Buffer.from('Photoshop 3.0\0Persona Inventada'))
    assertClean((await processPublicImage(iptc)).data)
  })

  test('stands the photo up for the eight EXIF orientations', async () => {
    // Where the red half of the stored pixels must be seen
    const red = { 1: [0.1, 0.5], 2: [0.9, 0.5], 3: [0.9, 0.5], 4: [0.1, 0.5], 5: [0.5, 0.1], 6: [0.5, 0.1], 7: [0.5, 0.9], 8: [0.5, 0.9] }
    for (const [orientation, [x, y]] of Object.entries(red)) {
      const original = await drawing(400, 200).withMetadata({ orientation: Number(orientation) }).jpeg({ quality: 95 }).toBuffer()
      const image = await processPublicImage(original)
      const isTurned = Number(orientation) >= 5
      assert.deepEqual([image.width, image.height], isTurned ? [200, 400] : [400, 200], orientation)
      assert.equal(await colorAt(image.data, x, y), 'red', orientation)
      assert.equal(await colorAt(image.data, 1 - x, 1 - y), 'blue', orientation)
      assertClean(image.data)
    }
  })

  test('keeps the transparency', async () => {
    for (const format of ['png', 'webp']) {
      const original = await withPrivateData(drawing(400, 200, { r: 0, g: 0, b: 0, alpha: 0 })).toFormat(format).toBuffer()
      const image = await processPublicImage(original)
      assert.deepEqual([image.contentType, image.extension], ['image/png', 'png'])
      assert.equal(await colorAt(image.data, 0.1, 0.5), 'red')
      assert.equal(await colorAt(image.data, 0.9, 0.5), 'transparent')
      assertClean(image.data)
    }
  })

  test('reduces big images, keeps the shape and never enlarges', async () => {
    const big = await processPublicImage(await drawing(5712, 4284).jpeg().toBuffer())
    assert.deepEqual([big.width, big.height], [2000, 1500])
    const transparent = await processPublicImage(await drawing(3000, 1500, { r: 0, g: 0, b: 0, alpha: 0 }).png().toBuffer())
    assert.deepEqual([transparent.width, transparent.height], [1200, 600])
    const small = await processPublicImage(await drawing(300, 200).jpeg().toBuffer())
    assert.deepEqual([small.width, small.height], [300, 200])
  })

  test('converts the wide colors of an iPhone to sRGB', async () => {
    const p3 = await sharp({ create: { width: 60, height: 60, channels: 3, background: { r: 200, g: 100, b: 50 } } }).withIccProfile('p3').png().toBuffer()
    assert.ok(findExtraData(p3).includes('ICC'))
    const expected = await sharp(p3).raw().toBuffer()
    const pixels = await sharp((await processPublicImage(p3)).data).raw().toBuffer()
    for (const channel of [0, 1, 2]) assert.ok(Math.abs(pixels[channel] - expected[channel]) <= 3)
  })

  test('rejects what cannot be processed, with a reason', async () => {
    const jpeg = await drawing(400, 200).jpeg().toBuffer()
    const rejected = [
      [Buffer.from('....ftypheic........'), /HEIC/], [Buffer.from('....ftypmif1........'), /HEIC/],
      [Buffer.from('GIF89a..............'), /no compatible/], [Buffer.from('%PDF-1.7 ............'), /no compatible/], [Buffer.alloc(0), /no compatible/],
      [jpeg.subarray(0, jpeg.length / 2), /dañada/], [Buffer.concat([jpeg.subarray(0, 4), Buffer.alloc(500, 7)]), /dañada/],
    ]
    for (const [file, message] of rejected) {
      await assert.rejects(processPublicImage(file), error => error instanceof PublicImageError && message.test(error.message))
    }
  })
})

describe('where a file goes', () => {
  const id = '11111111-2222-4333-8444-555555555555'
  const place = target => getUploadPlace(new URL(getUploadUrl(target), 'https://example.test').searchParams)

  test('always a new path in the folder of its device or model', () => {
    const device = place({ kind: 'device', deviceId: id })
    assert.equal(device.bucket, 'device-images')
    assert.match(device.getPath('jpg'), new RegExp(`^${id}/[0-9a-f-]{36}\\.jpg$`))
    assert.notEqual(device.getPath('jpg'), device.getPath('jpg'))

    const model = place({ kind: 'model', modelId: id, color: 'Titanio Natural/../x' })
    assert.equal(model.bucket, 'model-images')
    assert.match(model.getPath('png'), new RegExp(`^${id}/titanio-natural----x/[0-9a-f-]{36}\\.png$`))
  })

  test('rejects other folders and buckets', () => {
    for (const query of ['', 'kind=device', 'kind=device&id=../x', `kind=device&id=${id}/x`, `kind=model&id=${id}`, `kind=sale-request-images&id=${id}&color=x`]) {
      assert.equal(getUploadPlace(new URLSearchParams(query)), null, query)
    }
  })
})

describe('upload from the browser', () => {
  afterEach(() => mock.restoreAll())
  const target = { kind: 'device', deviceId: '11111111-2222-4333-8444-555555555555' }
  const files = ['a', 'b', 'c', 'd', 'e'].map(name => new File([name], `${name}.jpg`, { type: 'image/jpeg' }))
  const answer = (body, status = 200) => new Response(JSON.stringify(body), { status })

  test('keeps the order, whatever finishes first', async () => {
    mock.method(globalThis, 'fetch', async (_, { body }) => {
      const name = await body.text()
      await new Promise(resolve => setTimeout(resolve, name === 'a' ? 30 : 1))
      return answer({ path: `new/${name}` })
    })
    assert.deepEqual(await uploadPublicImages(files, target), ['new/a', 'new/b', 'new/c', 'new/d', 'new/e'])
  })

  test('after a failure, only sends the missing ones', async () => {
    const uploaded = new Map()
    let online = false
    const sent = []
    mock.method(globalThis, 'fetch', async (_, { body }) => {
      const name = await body.text()
      if (name === 'c' && !online) throw new TypeError('Failed to fetch')
      sent.push(name)
      return answer({ path: `new/${name}` })
    })
    await assert.rejects(uploadPublicImages(files, target, uploaded), /«c\.jpg» por un problema de conexión/)
    online = true
    assert.deepEqual(await uploadPublicImages(files, target, uploaded), ['new/a', 'new/b', 'new/c', 'new/d', 'new/e'])
    assert.deepEqual(sent.sort(), ['a', 'b', 'c', 'd', 'e'])
  })

  test('shows the reason given by the server', async () => {
    mock.method(globalThis, 'fetch', async () => answer({ error: 'La imagen está dañada.' }, 422))
    await assert.rejects(uploadPublicImages([files[0]], target), /No se ha subido «a\.jpg»\. La imagen está dañada\./)
    mock.method(globalThis, 'fetch', async () => new Response('<html>', { status: 413 }))
    await assert.rejects(uploadPublicImages([files[0]], target), /Inténtalo de nuevo/)
  })
})

describe('last check before linking a photo', () => {
  async function run({ stored, linked = [], readError = null }) {
    const removed = []
    const supabase = {
      from: () => ({ select: () => ({ in: async () => ({ data: readError ? null : linked.map(storage_path => ({ storage_path })), error: readError }) }) }),
      storage: { from: () => ({
        download: async path => ({ data: stored[path] ? new Blob([stored[path]]) : null }),
        remove: async paths => { removed.push(...paths); return { error: null } },
      }) },
    }
    return { error: await checkNewImages(supabase, 'device-images', Object.keys(stored)), removed }
  }

  test('accepts processed files, and deletes and rejects the others', async () => {
    const original = await withPrivateData(drawing(40, 20)).jpeg().toBuffer()
    const { data: clean } = await processPublicImage(original)
    assert.deepEqual(await run({ stored: {} }), { error: null, removed: [] })
    assert.deepEqual(await run({ stored: { clean } }), { error: null, removed: [] })
    assert.deepEqual(await run({ stored: { clean, original } }), { error: IMAGES_NOT_SAFE_ERROR, removed: ['original'] })
  })

  test('never touches a photo that is already linked', async () => {
    const original = await withPrivateData(drawing(40, 20)).jpeg().toBuffer()
    assert.deepEqual(await run({ stored: { original }, linked: ['original'] }), { error: null, removed: [] })
  })

  test('without being able to check, does not accept or delete anything', async () => {
    assert.deepEqual(await run({ stored: { missing: null } }), { error: IMAGES_NOT_CHECKED_ERROR, removed: [] })
    assert.deepEqual(await run({ stored: { original: Buffer.from('x') }, readError: {} }), { error: IMAGES_NOT_CHECKED_ERROR, removed: [] })
  })
})
