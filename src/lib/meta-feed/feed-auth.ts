import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * HTTP Basic authentication for the Meta feed.
 *
 * Meta documents basic auth (username + password) for scheduled feed URLs.
 * Credentials travel in the Authorization header, so they never appear in
 * URLs, access logs, analytics or referrers. Nothing in this module logs or
 * returns the provided or expected values.
 */

export type FeedAuthConfig =
  | { mode: 'basic'; username: string; password: string }
  | { mode: 'misconfigured' }

export type FeedAuthResult = 'allowed' | 'unauthorized' | 'misconfigured'

export const FEED_AUTH_REALM = 'KevPhones Meta feed'

/** Minimum password length accepted; shorter values are treated as a misconfiguration. */
export const MIN_FEED_PASSWORD_LENGTH = 16

/**
 * Authentication is ALWAYS required. There is no "open" mode: if either
 * variable is missing, empty, or invalid, the feed fails closed and never
 * serves inventory data (in any environment).
 */
export function resolveFeedAuthConfig(username: string | undefined, password: string | undefined): FeedAuthConfig {
  const user = username?.trim() ?? ''
  const pass = password ?? ''
  if (!user || user.includes(':') || pass.length < MIN_FEED_PASSWORD_LENGTH) return { mode: 'misconfigured' }
  return { mode: 'basic', username: user, password: pass }
}

function safeEqual(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided, 'utf8').digest()
  const b = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(a, b)
}

/** Parses "Basic base64(user:pass)". Returns null for anything else. */
export function parseBasicAuthorization(header: string | null): { username: string; password: string } | null {
  if (!header) return null
  const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header)
  if (!match) return null
  let decoded: string
  try {
    decoded = Buffer.from(match[1], 'base64').toString('utf8')
  } catch {
    return null
  }
  const separator = decoded.indexOf(':')
  if (separator < 0) return null
  return { username: decoded.slice(0, separator), password: decoded.slice(separator + 1) }
}

export function checkFeedAuth(config: FeedAuthConfig, authorizationHeader: string | null): FeedAuthResult {
  if (config.mode !== 'basic') return 'misconfigured'
  const credentials = parseBasicAuthorization(authorizationHeader)
  if (!credentials) return 'unauthorized'
  // Evaluate both comparisons to avoid leaking which one failed through timing.
  const userOk = safeEqual(credentials.username, config.username)
  const passOk = safeEqual(credentials.password, config.password)
  return userOk && passOk ? 'allowed' : 'unauthorized'
}
