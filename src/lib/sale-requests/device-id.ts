import { createHash } from 'node:crypto'

/**
 * Id of the device bought from a sale request: the same formula as step 3 of
 * convert_sale_request_to_device() (migration 066). Purchases before WEB-005 used a random id.
 */
export function getSaleRequestDeviceId(requestId: string): string {
  const hash = createHash('sha256').update(`sale-request-device:${requestId}`).digest('hex')
  const variant = ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16)
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}
