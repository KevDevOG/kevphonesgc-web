import { createHash } from 'node:crypto'

/**
 * Id of the device created from a sale request. It is always the same for one request, so if the
 * conversion is sent twice the primary key rejects the second device.
 */
export function buildConvertedDeviceId(requestId: string): string {
  const hash = createHash('sha256').update(`sale-request-device:${requestId.toLowerCase()}`).digest('hex')
  const variant = ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16)
  // Version 8 = custom, application-defined UUID (RFC 9562)
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}
