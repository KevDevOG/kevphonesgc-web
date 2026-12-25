// Tests for the internal emails about new sale requests and new wanted devices. Nothing is really sent.
import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// What the server actions need from Next.js and Supabase, replaced with controlled doubles
const doubles = {
  'server-only': '',
  'next/server': 'export const after = callback => globalThis.testAfter(callback)',
  'next/cache': 'export const revalidatePath = () => {}',
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => globalThis.testDatabase',
  '@/lib/supabase/server': 'export const createClient = () => { throw new Error("not used") }',
  '@/lib/auth/admin': 'export const verifyAdmin = async () => ({ isAuthorized: false })',
}
registerHooks({
  resolve: (specifier, context, next) => {
    if (specifier in doubles) return { url: `data:text/javascript,${encodeURIComponent(doubles[specifier])}`, shortCircuit: true }
    return specifier.startsWith('@/')
      ? next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context)
      : next(specifier, context)
  },
})

const { sendSaleRequestAdminNotification } = await import('../src/lib/notifications/sale-request-email.ts')
const { sendWantedDeviceAdminNotification } = await import('../src/lib/notifications/wanted-device-email.ts')
const { submitWantedDeviceAction } = await import('../src/actions/wanted-devices.ts')
const { finalizePublicSaleRequestAction } = await import('../src/actions/public-sale-request-finalize.ts')

const ID = '11111111-2222-4333-8444-555555555555'
const ENV = {
  RESEND_API_KEY: 'clave-de-prueba',
  SALE_REQUEST_NOTIFICATION_EMAIL: 'admin@example.com',
  RESEND_FROM_EMAIL: 'KevPhones <avisos@example.com>',
  NEXT_PUBLIC_SITE_URL: 'https://example.com/',
}
const saleRequest = { requestId: ID, modelName: 'iPhone 15 Pro', storage: '128 GB', color: 'Negro', estimatedMin: 400, estimatedMax: 450.5, customerName: 'Ana', customerLocation: 'Telde' }
const wantedDevice = { requestId: ID, model: 'iPhone 15 Pro', storage: '256 GB', color: null, maxBudget: 800, customerName: 'Ana' }

const answer = (status, body = {}) => async () => new Response(JSON.stringify(body), { status })
const plain = text => text.replace(/\u00a0/g, ' ')
let answers, sent, scheduled, logs

beforeEach(() => {
  Object.assign(process.env, ENV)
  answers = []
  sent = []
  scheduled = []
  logs = []
  globalThis.testAfter = callback => { scheduled.push(callback) }
  mock.method(globalThis, 'fetch', async (url, init) => {
    sent.push({ url, headers: init.headers, signal: init.signal, body: JSON.parse(init.body) })
    return (answers.shift() ?? answer(200))()
  })
  mock.method(globalThis, 'setTimeout', callback => { queueMicrotask(callback) })
  mock.method(console, 'error', (...args) => { logs.push(args.map(String).join(' ')) })
})
afterEach(() => {
  mock.restoreAll()
  for (const name of Object.keys(ENV)) delete process.env[name]
})
const runScheduled = async () => { for (const callback of scheduled.splice(0)) await callback() }

describe('content', () => {
  test('sale request: recipient, data, link to the request and its own key', async () => {
    await sendSaleRequestAdminNotification(saleRequest)
    assert.equal(sent.length, 1)
    const { url, headers, body } = sent[0]
    assert.equal(url, 'https://api.resend.com/emails')
    assert.deepEqual(body.to, ['admin@example.com'])
    assert.equal(body.subject, 'Nueva solicitud de venta — iPhone 15 Pro')
    assert.equal(headers['Idempotency-Key'], `sale-request/${ID}`)
    assert.equal(plain(body.text), `Nueva solicitud de venta

Dispositivo: iPhone 15 Pro · 128 GB · Negro
Cliente: Ana
Ubicación: Telde
Valoración: 400,00 € – 450,50 €

Ver solicitud: https://example.com/admin/solicitudes/${ID}`)
    assert.ok(body.html.includes(`href="https://example.com/admin/solicitudes/${ID}"`))
  })

  test('sale request without location or estimate', async () => {
    await sendSaleRequestAdminNotification({ ...saleRequest, customerLocation: null, estimatedMin: null, estimatedMax: null })
    assert.ok(!sent[0].body.text.includes('Ubicación'))
    assert.ok(sent[0].body.text.includes('Valoración: Sin estimación'))
  })

  test('wanted device: data, link to its section and its own key', async () => {
    await sendWantedDeviceAdminNotification(wantedDevice)
    const { headers, body } = sent[0]
    assert.equal(body.subject, 'Nueva búsqueda — iPhone 15 Pro')
    assert.equal(headers['Idempotency-Key'], `wanted-device/${ID}`)
    assert.equal(plain(body.text), `Nueva búsqueda de dispositivo

Dispositivo: iPhone 15 Pro · 256 GB
Cliente: Ana
Presupuesto máximo: 800,00 €

Ver búsquedas: https://example.com/admin/busquedas`)
    assert.ok(body.html.includes('href="https://example.com/admin/busquedas"'))
  })

  test('text written by a customer is never HTML, and the subject is one line', async () => {
    await sendWantedDeviceAdminNotification({ ...wantedDevice, model: 'iPhone\r\n<img src=x>', customerName: '<a href="https://malo.example">Ana</a>' })
    const { body } = sent[0]
    assert.equal(body.subject, 'Nueva búsqueda — iPhone <img src=x>')
    assert.ok(!body.html.includes('<img') && !body.html.includes('<a href="https://malo.example"'))
  })
})

describe('failures of the email service', () => {
  test('a temporary failure is retried once with the same key and the same content', async () => {
    answers = [answer(500)]
    await sendWantedDeviceAdminNotification(wantedDevice)
    assert.equal(sent.length, 2)
    assert.equal(sent[0].headers['Idempotency-Key'], sent[1].headers['Idempotency-Key'])
    assert.deepEqual(sent[0].body, sent[1].body)
    assert.equal(logs.length, 0)
  })

  test('no connection: two attempts, a log, and no exception', async () => {
    const offline = async () => { throw new TypeError('fetch failed') }
    answers = [offline, offline]
    await sendWantedDeviceAdminNotification(wantedDevice)
    assert.equal(sent.length, 2)
    assert.equal(logs.length, 1)
  })

  test('every attempt has a time limit', async () => {
    await sendWantedDeviceAdminNotification(wantedDevice)
    assert.ok(sent[0].signal instanceof AbortSignal)
  })

  test('a rejected email is not retried, and the log has no personal data', async () => {
    answers = [answer(403, { name: 'validation_error', message: 'Only admin@example.com is allowed' })]
    await sendWantedDeviceAdminNotification(wantedDevice)
    assert.equal(sent.length, 1)
    assert.match(logs[0], /403 \(validation_error\)/)
    assert.ok(!/example\.com|Ana|clave-de-prueba/.test(logs.join()))
  })

  test('409 means that Resend already has it', async () => {
    answers = [answer(500), answer(409)]
    await sendWantedDeviceAdminNotification(wantedDevice)
    assert.equal(sent.length, 2)
    assert.equal(logs.length, 0)
  })

  for (const name of Object.keys(ENV)) {
    test(`without ${name} nothing is sent and it is logged`, async () => {
      delete process.env[name]
      await sendWantedDeviceAdminNotification(wantedDevice)
      assert.equal(sent.length, 0)
      assert.equal(logs.length, 1)
    })
  }
})

describe('a new wanted device', () => {
  const input = { customer_name: ' Ana ', phone: '600 000 000', model: 'iPhone 15 Pro', storage: '256 GB', max_budget: 800, notes: 'Nota privada', source: 'home', website: '' }
  const database = insert => { globalThis.testDatabase = { from: () => ({ insert }) } }

  test('is saved first and notified after the answer, without the phone or the notes', async () => {
    let row
    database(async value => { row = value; return { error: null } })
    assert.deepEqual(await submitWantedDeviceAction(input), { success: true })
    assert.equal(sent.length, 0)
    await runScheduled()
    assert.equal(sent.length, 1)
    assert.equal(sent[0].headers['Idempotency-Key'], `wanted-device/${row.id}`)
    assert.ok(!/600 ?000 ?000|Nota privada/.test(JSON.stringify(sent[0].body)))
  })

  test('sent twice, it is notified once', async () => {
    const ids = new Set()
    database(async ({ id }) => ids.has(id) ? { error: { code: '23505' } } : (ids.add(id), { error: null }))
    assert.deepEqual(await submitWantedDeviceAction(input), { success: true })
    assert.deepEqual(await submitWantedDeviceAction(input), { success: true })
    await runScheduled()
    assert.equal(sent.length, 1)
  })

  test('is not notified when it is not saved', async () => {
    database(async () => ({ error: { code: '42501' } }))
    assert.equal((await submitWantedDeviceAction(input)).success, false)
    assert.equal((await submitWantedDeviceAction({ ...input, website: 'bot' })).success, false)
    assert.equal((await submitWantedDeviceAction({ ...input, model: '' })).success, false)
    assert.equal(scheduled.length, 0)
  })

  test('is accepted even if the notification cannot be scheduled', async () => {
    database(async () => ({ error: null }))
    globalThis.testAfter = () => { throw new Error('outside a request') }
    assert.deepEqual(await submitWantedDeviceAction(input), { success: true })
  })
})

describe('a new sale request', () => {
  const photos = ['front_on', 'front_off', 'back'].map(photoType => ({ photoType, storagePath: `prueba/${photoType}` }))
  const input = {
    sessionId: ID, modelId: ID, storage: '128 GB', color: 'Negro', batteryHealth: 90, batteryCycles: null, deviceCondition: 'good',
    hasBox: true, hasCable: true, hasInvoice: false, originalParts: true, fullyFunctional: true, blocked: false,
    customerName: 'Ana', customerLocation: 'Telde', source: 'direct', photos,
  }
  const database = (read, rpc = { data: ID, error: null }) => {
    globalThis.testDatabase = {
      rpc: async () => rpc,
      from: () => ({ select: () => ({ eq: () => ({ single: read }) }) }),
    }
  }

  test('is notified after the answer, with its estimate', async () => {
    database(async () => ({ data: { estimated_min: 400, estimated_max: 450, device_models: { name: 'iPhone 15 Pro' } }, error: null }))
    assert.deepEqual(await finalizePublicSaleRequestAction(input), { success: true, requestId: ID })
    assert.equal(sent.length, 0)
    await runScheduled()
    assert.equal(sent.length, 1)
    assert.ok(plain(sent[0].body.text).includes('Valoración: 400,00 € – 450,00 €'))
  })

  test('is accepted even if everything about the email fails', async () => {
    database(async () => { throw new Error('no database') })
    assert.deepEqual(await finalizePublicSaleRequestAction(input), { success: true, requestId: ID })
    await runScheduled()
    assert.equal(sent.length, 0)
    assert.equal(logs.length, 1)
  })

  test('already sent before: no second notification', async () => {
    database(async () => ({}), { data: null, error: { message: 'La sesión ya fue utilizada' } })
    assert.equal((await finalizePublicSaleRequestAction(input)).success, false)
    assert.equal(scheduled.length, 0)
  })
})
