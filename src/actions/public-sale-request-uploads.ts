'use server'

import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { getPhotoTypesError, LEGACY_PHOTO_TYPES } from '@/lib/sale-requests/photos'
import crypto from 'crypto'

export type CreateSessionInput = {
  customerPhone: string
  category: string
  customerName?: string | null
  customerLocation?: string | null
  /** Device and photos to upload. Pages opened before migration 067 do not send them. */
  deviceCondition?: string
  fullyFunctional?: boolean
  photoTypes?: string[]
  /** Session of a previous attempt that failed, to continue with it. */
  sessionId?: string | null
}

export type UploadTarget = {
  photoType: string
  path: string
  token: string
}

export type CreateSessionResponse = {
  success: boolean
  sessionId?: string
  /** The session of the previous attempt already ended in a request: there is nothing left to send. */
  alreadySubmitted?: boolean
  expiresInSeconds?: number
  requiredUploads?: UploadTarget[]
  optionalUploads?: UploadTarget[]
  error?: string
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SESSION_SECONDS = 7200 // 2 hours
const MIN_SECONDS_TO_RESUME = 600

export async function createSaleRequestUploadSessionAction(
  input: CreateSessionInput
): Promise<CreateSessionResponse> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { success: false, error: 'Datos no válidos.' }
  }

  const { customerPhone, category } = input

  if (!customerPhone || typeof customerPhone !== 'string') {
    return { success: false, error: 'Teléfono no válido.' }
  }

  const trimmedPhone = customerPhone.trim()
  if (!trimmedPhone || trimmedPhone.length > 30) {
    return { success: false, error: 'Teléfono no válido.' }
  }

  const normalizedPhone = trimmedPhone.replace(/[\s\-()]/g, '')
  if (!/^\+?[0-9]{6,15}$/.test(normalizedPhone)) {
    return { success: false, error: 'Teléfono no válido.' }
  }

  if (input.customerName !== undefined && input.customerName !== null) {
    if (typeof input.customerName !== 'string' || input.customerName.trim().length > 120) {
      return { success: false, error: 'Datos no válidos.' }
    }
  }

  if (input.customerLocation !== undefined && input.customerLocation !== null) {
    if (typeof input.customerLocation !== 'string' || input.customerLocation.trim().length > 150) {
      return { success: false, error: 'Datos no válidos.' }
    }
  }

  if (!category || typeof category !== 'string') {
    return { success: false, error: 'Categoría no válida.' }
  }

  const validCategories = ['iphone', 'ps5', 'nintendo_switch']
  if (!validCategories.includes(category)) {
    return { success: false, error: 'Categoría no válida.' }
  }

  // Current category support limitation
  if (category === 'ps5' || category === 'nintendo_switch') {
    return {
      success: false,
      error: 'La subida guiada de fotos para esta categoría todavía no está disponible.'
    }
  }

  let photoTypes: string[] = LEGACY_PHOTO_TYPES
  if (input.photoTypes !== undefined) {
    if (
      !Array.isArray(input.photoTypes) ||
      typeof input.deviceCondition !== 'string' ||
      typeof input.fullyFunctional !== 'boolean'
    ) {
      return { success: false, error: 'Datos no válidos.' }
    }
    const photoTypesError = getPhotoTypesError(
      { deviceCondition: input.deviceCondition, fullyFunctional: input.fullyFunctional },
      input.photoTypes
    )
    if (photoTypesError) return { success: false, error: photoTypesError }
    photoTypes = input.photoTypes
  }

  if (input.sessionId && (typeof input.sessionId !== 'string' || !UUID_REGEX.test(input.sessionId))) {
    return { success: false, error: 'Datos no válidos.' }
  }

  try {
    const adminClient = createSupabaseAdminClient()

    let sessionId: string | null = null
    let expiresInSeconds = SESSION_SECONDS

    // Continue the session of a failed attempt, only if it belongs to the same phone
    if (input.sessionId) {
      const { data: previous, error: previousError } = await adminClient
        .from('sale_request_upload_sessions')
        .select('customer_phone, category, expires_at, completed_at')
        .eq('id', input.sessionId)
        .maybeSingle()

      if (previousError) {
        return { success: false, error: 'No se pudo preparar la subida de fotos. Inténtalo de nuevo.' }
      }
      // The session of another phone is ignored, and nothing is said about it
      if (previous && previous.customer_phone === normalizedPhone && previous.category === category) {
        // The request was saved but its answer never arrived: sending it again would duplicate it
        if (previous.completed_at) {
          return { success: true, sessionId: input.sessionId, alreadySubmitted: true }
        }
        const secondsLeft = Math.floor((new Date(previous.expires_at).getTime() - Date.now()) / 1000)
        if (secondsLeft >= MIN_SECONDS_TO_RESUME) {
          sessionId = input.sessionId
          expiresInSeconds = secondsLeft
        }
      }
    }

    // Create temporary session via RPC
    if (!sessionId) {
      const { data: newSessionId, error: rpcError } = await adminClient.rpc(
        'create_sale_request_upload_session',
        {
          p_customer_phone: normalizedPhone,
          p_category: category,
        }
      )

      if (rpcError || !newSessionId) {
        if (rpcError?.message?.includes('reciente con este teléfono')) {
          return {
            success: false,
            error: 'Ya existe una sesión reciente. Espera un momento antes de intentarlo de nuevo.',
          }
        }
        return {
          success: false,
          error: 'No se pudo preparar la subida de fotos. Inténtalo de nuevo.',
        }
      }
      sessionId = newSessionId as string
    }

  const bucket = 'sale-request-images'

  const requiredPhotoTypes = photoTypes.filter(type => type !== 'extra')
  const extraCount = photoTypes.length - requiredPhotoTypes.length

  const requiredUploads: UploadTarget[] = []
  const optionalUploads: UploadTarget[] = []

  let hasError = false

  // Generate required targets
  for (const photoType of requiredPhotoTypes) {
    const path = `${sessionId}/${photoType}/${crypto.randomUUID()}`
    const { data, error } = await adminClient.storage
      .from(bucket)
      .createSignedUploadUrl(path)

    if (error || !data) {
      hasError = true
      break
    }

    requiredUploads.push({
      photoType,
      path: data.path,
      token: data.token,
    })
  }

  // Generate optional extra targets
  if (!hasError) {
    for (let i = 0; i < extraCount; i++) {
      const path = `${sessionId}/extra/${crypto.randomUUID()}`
      const { data, error } = await adminClient.storage
        .from(bucket)
        .createSignedUploadUrl(path)

      if (error || !data) {
        hasError = true
        break
      }

      optionalUploads.push({
        photoType: 'extra',
        path: data.path,
        token: data.token,
      })
    }
  }

    // If any generation failed, abort and return generic error
    if (hasError) {
      // Storage objects don't actually exist until uploaded, so no bucket cleanup needed here.
      return {
        success: false,
        error: 'No se pudo preparar la subida de fotos. Inténtalo de nuevo.',
      }
    }

    return {
      success: true,
      sessionId,
      expiresInSeconds,
      requiredUploads,
      optionalUploads,
    }
  } catch (err) {
    return {
      success: false,
      error: 'No se pudo preparar la subida de fotos. Inténtalo de nuevo.',
    }
  }
}
