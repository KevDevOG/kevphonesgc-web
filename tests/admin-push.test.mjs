// Tests for the push notifications of the administrator. Nothing is really sent.
import { test, describe, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createECDH } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import vm from 'node:vm'

const doubles = {
  'server-only': '',
  'web-push': 'export const sendNotification = (...args) => globalThis.testSend(...args)',
  'next/headers': 'export const headers = async () => new Headers({ "user-agent": globalThis.testUserAgent })',
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => globalThis.testDatabase',
  '@/lib/supabase/server': 'export const createClient = async () => globalThis.testDatabase',
  '@/lib/auth/admin': 'export const verifyAdmin = async () => ({ isAuthorized: globalThis.testIsAdmin })',
}
registerHooks({
  resolve: (specifier, context, next) => {
    if (specifier in doubles) return { url: `data:text/javascript,${encodeURIComponent(doubles[specifier])}`, shortCircuit: true }
    return specifier.startsWith('@/')
      ? next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context)
      : next(specifier, context)
  },
})

const { getDeviceLabel, isPushServiceUrl, parsePushSubscription } = await import('../src/lib/notifications/push-subscription.ts')
const { getVapidPublicKey, notifyAdminDevices, sendPush } = await import('../src/lib/notifications/admin-push.ts')
const { getPushDevicesAction, removePushDeviceAction, savePushDeviceAction, sendTestPushAction } = await import('../src/actions/admin-push.ts')

const createKeys = () => {
  const ecdh = createECDH('prime256v1')
  return { publicKey: ecdh.generateKeys('base64url'), privateKey: ecdh.getPrivateKey().toString('base64url').padStart(43, 'A') }
}
const vapid = createKeys()
const ID = '11111111-2222-4333-8444-555555555555'
const APPLE = 'https://web.push.apple.com/QOtest'
const keys = { p256dh: createKeys().publicKey, auth: 'a'.repeat(22) }
const device = (id, endpoint = `https://web.push.apple.com/${id}`) => ({ id, endpoint, ...keys, device_label: 'iPhone', created_at: '2026-12-25T10:00:00Z' })
const message = { title: 'a', body: 'b', path: '/admin', tag: 'c' }
const rejected = statusCode => async () => { throw Object.assign(new Error('no'), { statusCode, endpoint: APPLE }) }

/** The few operations that the code uses, over a list of rows. */
function createDatabase({ rows = [], decision = 'send', claimError = null, readError = null } = {}) {
  const calls = []
  const done = { error: null }
  return {
    rows,
    calls,
    rpc: async (name, args) => { calls.push([name, args]); return { data: decision, error: claimError } },
    from: () => ({
      select: () => {
        const result = { data: readError ? null : [...rows], error: readError }
        return Object.assign(Promise.resolve(result), { order: async () => result })
      },
      delete: () => {
        const remove = ids => { calls.push(['delete', ids]); for (const id of ids) rows.splice(rows.findIndex(row => row.id === id) >>> 0, 1); return done }
        return { in: async (_, ids) => remove(ids), eq: async (_, id) => remove([id]) }
      },
      upsert: async (row, options) => {
        calls.push(['upsert', row, options])
        const index = rows.findIndex(item => item.endpoint === row.endpoint)
        if (index >= 0) Object.assign(rows[index], row)
        else rows.push({ id: `nuevo-${rows.length}`, created_at: '2026-12-25T10:00:00Z', ...row })
        return done
      },
    }),
  }
}

let sent, answers, logs
beforeEach(() => {
  process.env.VAPID_PRIVATE_KEY = vapid.privateKey
  sent = []
  answers = []
  logs = []
  globalThis.testIsAdmin = true
  globalThis.testUserAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15'
  globalThis.testDatabase = createDatabase()
  globalThis.testSend = async (target, payload, options) => {
    sent.push({ target, payload: JSON.parse(payload), options })
    return (answers.shift() ?? (async () => ({ statusCode: 201 })))()
  }
  mock.method(globalThis, 'setTimeout', callback => { queueMicrotask(callback) })
  mock.method(console, 'error', (...args) => { logs.push(args.map(String).join(' ')) })
})
afterEach(() => {
  mock.restoreAll()
  delete process.env.VAPID_PRIVATE_KEY
})

describe('validation of a subscription', () => {
  for (const url of [APPLE, 'https://fcm.googleapis.com/fcm/send/abc:def', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://wns2-par02p.notify.windows.com/w/?token=abc%3d']) {
    test(`accepts ${new URL(url).hostname}`, () => assert.ok(isPushServiceUrl(url)))
  }
  for (const url of [
    'http://web.push.apple.com/a', 'https://example.com/a', 'https://web.push.apple.com.example.com/a', 'https://example.com/web.push.apple.com',
    'https://notpush.apple.com/a', 'https://fcm.googleapis.com@example.com/a', 'https://a:b@web.push.apple.com/a', 'https://web.push.apple.com:8443/a',
    'https://web.push.apple.com/a#b', 'https://127.0.0.1/a', 'https://localhost/a', 'https://169.254.169.254/latest', 'file:///etc/passwd', 'web.push.apple.com/a', '',
    `https://web.push.apple.com/${'a'.repeat(2048)}`,
  ]) {
    test(`rejects ${url.slice(0, 50) || 'an empty address'}`, () => assert.equal(isPushServiceUrl(url), false))
  }

  test('keeps only the three values that are needed', () => {
    assert.deepEqual(parsePushSubscription({ endpoint: APPLE, expirationTime: null, keys, user_id: 'otro' }), { endpoint: APPLE, ...keys })
  })

  test('rejects missing or false keys', () => {
    const notInCurve = `B${'A'.repeat(86)}`
    for (const input of [null, undefined, 'texto', {}, { endpoint: APPLE }, { endpoint: APPLE, keys: { ...keys, auth: 'corta' } }, { endpoint: APPLE, keys: { ...keys, p256dh: notInCurve } }, { endpoint: [APPLE], keys }]) {
      assert.equal(parsePushSubscription(input), null)
    }
  })

  test('device names', () => {
    assert.equal(getDeviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) Safari/604.1'), 'iPhone')
    assert.equal(getDeviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/143.0 Safari/537.36'), 'Mac · Chrome')
    assert.equal(getDeviceLabel(''), 'Otro dispositivo')
  })
})

describe('sending to a device', () => {
  test('the public key is the one of the private key', () => assert.equal(getVapidPublicKey(), vapid.publicKey))

  test('without a valid private key there is nothing to send, and it is never shown', async () => {
    for (const value of [undefined, '', 'no-es-una-clave', vapid.publicKey]) {
      if (value === undefined) delete process.env.VAPID_PRIVATE_KEY
      else process.env.VAPID_PRIVATE_KEY = value
      assert.equal(getVapidPublicKey(), null)
      assert.equal(await sendPush(device('a'), message), 'failed')
    }
    assert.equal(sent.length, 0)
    assert.ok(!logs.join().includes(vapid.publicKey) && !logs.join().includes('no-es-una-clave'))
  })

  test('has a time limit, and an address that is not a push service is never called', async () => {
    assert.equal(await sendPush(device('a'), message), 'sent')
    assert.ok(sent[0].options.timeout <= 10000)
    assert.equal(await sendPush(device('a', 'https://example.com/a'), message), 'failed')
    assert.equal(sent.length, 1)
  })

  for (const [name, failure, attempts, result] of [
    ['a temporary failure is retried once', [rejected(503)], 2, 'sent'],
    ['no connection: two attempts', [rejected(undefined), rejected(undefined)], 2, 'failed'],
    ['a rejection is not retried', [rejected(403)], 1, 'failed'],
    ['404 is an expired device', [rejected(404)], 1, 'expired'],
    ['410 is an expired device', [rejected(410)], 1, 'expired'],
  ]) {
    test(name, async () => {
      answers = failure
      assert.equal(await sendPush(device('a'), message), result)
      assert.equal(sent.length, attempts)
      assert.equal(logs.length, result === 'failed' ? 1 : 0)
      assert.ok(!/QOtest|\/a|aaaa/.test(logs.join()) && !logs.join().includes(keys.p256dh))
    })
  }
})

describe('a new record', () => {
  test('is notified to every device with a link to its section, and without data of the customer', async () => {
    globalThis.testDatabase = createDatabase({ rows: [device('a'), device('b')] })
    await notifyAdminDevices('sale_request', ID)
    assert.deepEqual(sent.map(item => item.target.endpoint), ['https://web.push.apple.com/a', 'https://web.push.apple.com/b'])
    assert.deepEqual(sent[0].payload, { title: 'Nueva solicitud de venta', body: 'Toca para verla en el panel.', path: `/admin/solicitudes/${ID}`, tag: `sale_request-${ID}` })

    sent = []
    await notifyAdminDevices('wanted_device', ID)
    assert.deepEqual(sent[0].payload, { title: 'Nueva búsqueda de dispositivo', body: 'Toca para verla en el panel.', path: '/admin/busquedas', tag: `wanted_device-${ID}` })
  })

  test('in a burst, one summary with a link to the list', async () => {
    globalThis.testDatabase = createDatabase({ rows: [device('a')], decision: 'summary' })
    await notifyAdminDevices('sale_request', ID)
    assert.equal(sent[0].payload.path, '/admin/solicitudes')
    assert.equal(sent[0].payload.title, 'Varias solicitudes de venta nuevas')
  })

  for (const options of [{ decision: 'skip' }, { decision: null }, { decision: null, claimError: { code: 'PGRST202' } }, { readError: { code: '42501' } }]) {
    test(`nothing is sent with ${JSON.stringify(options)}`, async () => {
      globalThis.testDatabase = createDatabase({ rows: [device('a')], ...options })
      await notifyAdminDevices('sale_request', ID)
      assert.equal(sent.length, 0)
    })
  }

  test('without the key of the server, the database is not even used', async () => {
    delete process.env.VAPID_PRIVATE_KEY
    globalThis.testDatabase = createDatabase({ rows: [device('a')] })
    await notifyAdminDevices('sale_request', ID)
    assert.equal(globalThis.testDatabase.calls.length, 0)
  })

  test('only the expired devices are removed, and one that fails does not stop the others', async () => {
    const database = globalThis.testDatabase = createDatabase({ rows: [device('a'), device('b'), device('c')] })
    answers = [rejected(410), rejected(403)]
    await notifyAdminDevices('sale_request', ID)
    assert.equal(sent.length, 3)
    assert.deepEqual(database.rows.map(row => row.id), ['b', 'c'])
  })
})

describe('actions of the panel', () => {
  test('without the session of the administrator nothing is read, saved, removed or sent', async () => {
    globalThis.testIsAdmin = false
    const database = globalThis.testDatabase = createDatabase({ rows: [device('a')] })
    for (const result of [
      await getPushDevicesAction(APPLE), await savePushDeviceAction({ endpoint: APPLE, keys }),
      await removePushDeviceAction(ID, null), await sendTestPushAction('https://web.push.apple.com/a'),
    ]) {
      assert.equal(result.success, false)
      assert.ok(!('devices' in result))
    }
    assert.equal(database.calls.length, 0)
    assert.equal(sent.length, 0)
  })

  test('the same device twice is one device, and its address and keys are not returned', async () => {
    await savePushDeviceAction({ endpoint: APPLE, keys })
    const result = await savePushDeviceAction({ endpoint: APPLE, keys })
    assert.deepEqual(result.devices.map(({ label, isCurrent }) => [label, isCurrent]), [['iPhone', true]])
    assert.ok(!JSON.stringify(result).includes('push.apple.com') && !JSON.stringify(result).includes(keys.auth))
  })

  test('an invalid subscription is not saved', async () => {
    assert.equal((await savePushDeviceAction({ endpoint: 'https://example.com/a', keys })).success, false)
    assert.equal(globalThis.testDatabase.calls.length, 0)
  })

  test('there is a maximum of devices, but the saved ones can be renewed', async () => {
    globalThis.testDatabase = createDatabase({ rows: Array.from({ length: 10 }, (_, index) => device(`d${index}`)) })
    assert.equal((await savePushDeviceAction({ endpoint: APPLE, keys })).success, false)
    assert.equal((await savePushDeviceAction({ endpoint: 'https://web.push.apple.com/d3', keys })).success, true)
  })

  test('the test goes only to the device that asks for it', async () => {
    globalThis.testDatabase = createDatabase({ rows: [device('a'), device('b')] })
    assert.deepEqual(await sendTestPushAction('https://web.push.apple.com/b'), { success: true })
    assert.deepEqual(sent.map(item => item.target.endpoint), ['https://web.push.apple.com/b'])
    assert.equal((await sendTestPushAction('https://web.push.apple.com/desconocido')).success, false)
    assert.equal(sent.length, 1)
  })

  test('a test to an expired device removes it', async () => {
    const database = globalThis.testDatabase = createDatabase({ rows: [device('a')] })
    answers = [rejected(410)]
    assert.equal((await sendTestPushAction('https://web.push.apple.com/a')).success, false)
    assert.equal(database.rows.length, 0)
  })

  test('only an id can be removed', async () => {
    assert.equal((await removePushDeviceAction('id=neq.0', null)).success, false)
    assert.equal(globalThis.testDatabase.calls.length, 0)
  })
})

describe('service worker', () => {
  const source = readFileSync(new URL('../public/panel-sw.js', import.meta.url), 'utf8')
  const start = (windows = []) => {
    const events = {}
    const shown = []
    const opened = []
    const self = {
      location: { origin: 'https://kevphones.es' },
      addEventListener: (name, listener) => { events[name] = listener },
      skipWaiting: () => {},
      registration: { showNotification: async (title, options) => { shown.push({ title, ...options }) } },
      clients: { matchAll: async () => windows, openWindow: async url => { opened.push(url) } },
    }
    vm.runInNewContext(source, { self, URL })
    const fire = async (name, event) => { let work; events[name]({ ...event, waitUntil: promise => { work = promise } }); await work }
    return { events, shown, opened, fire }
  }
  const click = path => ({ notification: { close() {}, data: { path } } })

  test('cannot store or answer any page', () => {
    assert.deepEqual(Object.keys(start().events).sort(), ['install', 'notificationclick', 'push'])
    assert.ok(!/\bcaches\b|indexedDB|fetch\(|importScripts/.test(source))
  })

  test('shows the message, and always something', async () => {
    const { shown, fire } = start()
    await fire('push', { data: { json: () => ({ title: 'Nueva', body: 'Toca', path: '/admin/busquedas', tag: 'x' }) } })
    await fire('push', { data: { json: () => { throw new SyntaxError('no') } } })
    await fire('push', { data: null })
    assert.deepEqual(shown.map(item => [item.title, item.tag, item.data.path]), [['Nueva', 'x', '/admin/busquedas'], ['KevPhones Admin', 'panel', '/admin'], ['KevPhones Admin', 'panel', '/admin']])
  })

  test('opens only sections of the panel', async () => {
    const { opened, fire } = start()
    for (const path of [`/admin/solicitudes/${ID}`, '/admin', 'https://example.com/admin', '//example.com/admin', '/stock', '/administrador', undefined, 'http://[']) {
      await fire('notificationclick', click(path))
    }
    const home = 'https://kevphones.es/admin'
    assert.deepEqual(opened, [`${home}/solicitudes/${ID}`, home, home, home, home, home, home, home])
  })

  test('uses the window that is already there, and never moves another one', async () => {
    let focused = 0
    const windows = [{ url: 'https://kevphones.es/admin/stock/nuevo', focus() { throw new Error('other section') } }, { url: 'https://kevphones.es/admin/busquedas', focus: async () => { focused++ } }]
    const { opened, fire } = start(windows)
    await fire('notificationclick', click('/admin/busquedas'))
    assert.deepEqual([focused, opened.length], [1, 0])
    await fire('notificationclick', click('/admin/solicitudes'))
    assert.deepEqual([focused, opened.length], [1, 1])
  })
})
