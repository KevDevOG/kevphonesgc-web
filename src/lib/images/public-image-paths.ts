export const DEVICE_IMAGES_BUCKET = 'device-images'
export const MODEL_IMAGES_BUCKET = 'model-images'

/** Vercel rejects request bodies over 4.5 MB before they reach the code. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type UploadTarget = { kind: 'device'; deviceId: string } | { kind: 'model'; modelId: string; color: string }

export function getUploadUrl(target: UploadTarget): string {
  const params: Record<string, string> = target.kind === 'device'
    ? { kind: 'device', id: target.deviceId }
    : { kind: 'model', id: target.modelId, color: target.color }
  return `/api/admin/images?${new URLSearchParams(params)}`
}

/** Where a new file goes: always a new path, so no file is ever replaced. Null if the request is not valid. */
export function getUploadPlace(params: URLSearchParams): { bucket: string; modelId?: string; getPath: (extension: string) => string } | null {
  const id = params.get('id') ?? ''
  if (!UUID.test(id)) return null

  if (params.get('kind') === 'device') {
    return { bucket: DEVICE_IMAGES_BUCKET, getPath: extension => `${id}/${crypto.randomUUID()}.${extension}` }
  }

  const color = params.get('color')?.trim()
  if (params.get('kind') !== 'model' || !color || color.length > 80) return null
  const folder = color.toLowerCase().replace(/[^a-z0-9]/g, '-')
  return { bucket: MODEL_IMAGES_BUCKET, modelId: id, getPath: extension => `${id}/${folder}/${crypto.randomUUID()}.${extension}` }
}
