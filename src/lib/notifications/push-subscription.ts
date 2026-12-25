import { ECDH } from 'node:crypto'

export type PushTarget = { endpoint: string; p256dh: string; auth: string }

// The push services of Safari, Chrome and other Chromium browsers, Firefox, and Edge
const PUSH_HOSTS = [
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
]

/** The server sends requests to this address, so it can only be HTTPS and one of the known services. */
export function isPushServiceUrl(value: string): boolean {
  if (value.length > 2048) return false
  try {
    const url = new URL(value)
    return url.href === value
      && url.protocol === 'https:'
      && !url.username && !url.password && !url.port && !url.hash
      && PUSH_HOSTS.some(host => host.test(url.hostname))
  } catch {
    return false
  }
}

function isPublicKey(value: string): boolean {
  if (!/^B[A-Za-z0-9_-]{86}$/.test(value)) return false
  try {
    // Fails if it is not a point of the curve
    ECDH.convertKey(value, 'prime256v1', 'base64url', 'hex', 'compressed')
    return true
  } catch {
    return false
  }
}

/** Checks what the browser sends (PushSubscription.toJSON). Returns null if anything is not valid. */
export function parsePushSubscription(input: unknown): PushTarget | null {
  const { endpoint, keys } = (input ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  const p256dh = keys?.p256dh
  const auth = keys?.auth
  if (typeof endpoint !== 'string' || typeof p256dh !== 'string' || typeof auth !== 'string') return null
  if (!isPushServiceUrl(endpoint) || !isPublicKey(p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(auth)) return null
  return { endpoint, p256dh, auth }
}

/** Name for the list of devices, from the User-Agent header. */
export function getDeviceLabel(userAgent: string): string {
  const system = [['iPhone', /iPhone/], ['iPad', /iPad/], ['Android', /Android/], ['Mac', /Macintosh/], ['Windows', /Windows/]] as const
  const browser = [['Edge', /Edg/], ['Firefox', /Firefox|FxiOS/], ['Chrome', /Chrome|CriOS/], ['Safari', /Safari/]] as const
  const find = (list: ReadonlyArray<readonly [string, RegExp]>) => list.find(([, pattern]) => pattern.test(userAgent))?.[0]
  const name = find(system)
  // On the iPhone and the iPad only the installed app receives them, whatever the browser
  if (name === 'iPhone' || name === 'iPad') return name
  return [name, find(browser)].filter(Boolean).join(' · ') || 'Otro dispositivo'
}
