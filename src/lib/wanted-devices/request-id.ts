import { createHash } from 'node:crypto'

/**
 * Deterministic UUID for a wanted-device request. The same content sent twice on the same UTC
 * day (double tap, or a retry after a lost response) gets the same primary key, so the database
 * keeps a single row without the server needing permission to read existing requests.
 */
export function buildWantedRequestId(
  fields: ReadonlyArray<string | number | null>,
  now: Date = new Date()
): string {
  const hash = createHash('sha256')
    .update(JSON.stringify([now.toISOString().slice(0, 10), ...fields]))
    .digest('hex')
  const variant = ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16)
  // Version 8 = custom, application-defined UUID (RFC 9562)
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}
