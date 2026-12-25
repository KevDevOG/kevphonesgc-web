import 'server-only'

import { createECDH } from 'node:crypto'
import { sendNotification } from 'web-push'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { isPushServiceUrl, type PushTarget } from '@/lib/notifications/push-subscription'

const CONTACT_URL = 'https://kevphones.es'
const ATTEMPT_TIMEOUT_MS = 8000
const RETRY_DELAY_MS = 1000
const MAX_ATTEMPTS = 2
/** How long the push service keeps a message for a device that is off. */
const TTL_SECONDS = 24 * 60 * 60

/** Encrypted for the device, but shown on its lock screen: never personal data of a customer. */
export type PushMessage = { title: string; body: string; path: string; tag: string }
export type PushKind = 'sale_request' | 'wanted_device'
export type PushResult = 'sent' | 'expired' | 'failed'

const MESSAGES: Record<PushKind, { title: string; many: string; list: string; getPath: (id: string) => string }> = {
  sale_request: {
    title: 'Nueva solicitud de venta',
    many: 'Varias solicitudes de venta nuevas',
    list: '/admin/solicitudes',
    getPath: id => `/admin/solicitudes/${id}`,
  },
  wanted_device: {
    title: 'Nueva búsqueda de dispositivo',
    many: 'Varias búsquedas nuevas',
    list: '/admin/busquedas',
    getPath: () => '/admin/busquedas',
  },
}

/** The public key comes from the private one, so the two can never be mismatched. */
function getVapidKeys(): { publicKey: string; privateKey: string } | null {
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  if (!privateKey) return null
  try {
    const ecdh = createECDH('prime256v1')
    ecdh.setPrivateKey(privateKey, 'base64url')
    if (Buffer.from(privateKey, 'base64url').length !== 32) throw new Error('length')
    return { publicKey: ecdh.getPublicKey('base64url'), privateKey }
  } catch {
    console.error('[admin-push] VAPID_PRIVATE_KEY is not valid.')
    return null
  }
}

/** For the browser. Null when the notifications are not configured. */
export function getVapidPublicKey(): string | null {
  return getVapidKeys()?.publicKey ?? null
}

/** It never throws, and it never logs the address or the keys of the device. */
export async function sendPush({ endpoint, p256dh, auth }: PushTarget, message: PushMessage): Promise<PushResult> {
  const keys = getVapidKeys()
  if (!keys || !isPushServiceUrl(endpoint)) return 'failed'

  let failure = 'unknown'
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS))
    try {
      await sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(message), {
        vapidDetails: { subject: CONTACT_URL, ...keys },
        TTL: TTL_SECONDS,
        urgency: 'high',
        timeout: ATTEMPT_TIMEOUT_MS,
      })
      return 'sent'
    } catch (err) {
      const status = (err as { statusCode?: number } | null)?.statusCode
      if (status === 404 || status === 410) return 'expired'
      failure = status ? `status ${status}` : 'no connection'
      if (status && status !== 429 && status < 500) break
    }
  }
  console.error(`[admin-push] Not sent to ${new URL(endpoint).hostname}: ${failure}.`)
  return 'failed'
}

/** Notifies every device of the administrator about a record that is already saved. */
export async function notifyAdminDevices(kind: PushKind, recordId: string): Promise<void> {
  if (!getVapidKeys()) return

  const supabase = createSupabaseAdminClient()
  // The database decides: once for each record, and without bursts
  const { data: decision, error: claimError } = await supabase.rpc('claim_admin_push', { p_kind: kind, p_record_id: recordId })
  if (claimError) {
    console.error('[admin-push] Could not claim the notification:', claimError.code)
    return
  }
  if (decision !== 'send' && decision !== 'summary') return

  const { data: devices, error: devicesError } = await supabase.from('admin_push_subscriptions').select('id, endpoint, p256dh, auth')
  if (devicesError) {
    console.error('[admin-push] Could not read the devices:', devicesError.code)
    return
  }

  const { title, many, list, getPath } = MESSAGES[kind]
  const message: PushMessage = decision === 'send'
    ? { title, body: 'Toca para verla en el panel.', path: getPath(recordId), tag: `${kind}-${recordId}` }
    : { title: many, body: 'Toca para verlas en el panel.', path: list, tag: `${kind}-summary` }

  const results = await Promise.all(devices.map(device => sendPush(device, message)))
  const expired = devices.filter((_, index) => results[index] === 'expired').map(device => device.id)
  if (expired.length > 0) {
    const { error } = await supabase.from('admin_push_subscriptions').delete().in('id', expired)
    if (error) console.error('[admin-push] Could not remove the expired devices:', error.code)
  }
}
