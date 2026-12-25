'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { buildConvertedDeviceId } from '@/lib/sale-requests/device-id'

const ADMIN_UUID = '76320352-4c29-42ad-a105-345e0b5928dd'

/**
 * Changes the status of a request by hand. If `expectedStatus` is given, the change is only made
 * while the request still has that status, so an outdated list cannot undo a later change.
 */
export async function updateSaleRequestStatusAction(requestId: string, status: string, expectedStatus?: string) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== ADMIN_UUID) {
    return { error: 'No autorizado' }
  }

  if (status === 'purchased') {
    return { error: 'El estado Comprado solo puede asignarse al convertir la solicitud en una compra.' }
  }

  if (!['new', 'in_progress', 'discarded'].includes(status)) {
    return { error: 'Estado inválido' }
  }

  // The conditions are part of the update itself, so a purchase completed at the same time in
  // another tab cannot be overwritten. Repeating the current status does not touch updated_at.
  let update = supabase
    .from('sale_requests')
    .update({ status })
    .eq('id', requestId)
    .neq('status', 'purchased')
    .neq('status', status)
  if (expectedStatus) update = update.eq('status', expectedStatus)

  const { data: updated, error } = await update.select('id')

  if (error) {
    console.error('Error updating sale request status:', error)
    return { error: 'No se pudo actualizar el estado de la solicitud. Inténtalo de nuevo.' }
  }

  revalidatePath('/admin')
  revalidatePath('/admin/solicitudes')
  revalidatePath(`/admin/solicitudes/${requestId}`)

  if (updated.length === 0) {
    const { data: current, error: currentError } = await supabase
      .from('sale_requests')
      .select('status')
      .eq('id', requestId)
      .maybeSingle()

    if (currentError) {
      console.error('Error reading sale request status:', currentError)
      return { error: 'No se pudo actualizar el estado de la solicitud. Inténtalo de nuevo.' }
    }
    if (!current) return { error: 'Solicitud no encontrada.' }
    if (current.status === 'purchased') {
      return { error: 'Esta solicitud ya se ha convertido en una compra y su estado no se puede cambiar.' }
    }
    if (current.status !== status) {
      return { error: 'El estado de la solicitud ha cambiado. Revísala antes de continuar.' }
    }
  }

  return { success: true }
}

export async function convertRequestToDeviceAction(requestId: string, formData: FormData) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== ADMIN_UUID) {
    return { error: 'No autorizado' }
  }

  // 1. Verify request is not already purchased
  const { data: request, error: requestError } = await supabase
    .from('sale_requests')
    .select('status')
    .eq('id', requestId)
    .single()

  if (requestError || !request) {
    return { error: 'Solicitud no encontrada.' }
  }

  if (request.status === 'purchased') {
    return { error: 'Esta solicitud ya ha sido convertida en dispositivo.' }
  }

  // 2. Extract Data from FormData
  const modelId = formData.get('model_id') as string
  const storage = formData.get('storage') as string | null
  const color = formData.get('color') as string | null
  const imeiSerialRaw = formData.get('imei_serial') as string
  const imeiSerial = imeiSerialRaw?.trim() || null
  const condition = formData.get('condition') as string
  
  const sellerName = formData.get('seller_name') as string
  const sellerPhone = formData.get('seller_phone') as string
  const sellerLocationRaw = formData.get('seller_location') as string
  const sellerLocation = sellerLocationRaw?.trim() || null
  
  const batteryHealthStr = formData.get('battery_health') as string
  const batteryCyclesStr = formData.get('battery_cycles') as string
  
  const hasBox = formData.get('has_box') === 'on' || formData.get('has_box') === 'true'
  const hasCable = formData.get('has_cable') === 'on' || formData.get('has_cable') === 'true'
  const hasInvoice = formData.get('has_invoice') === 'on' || formData.get('has_invoice') === 'true'
  const originalParts = formData.get('original_parts') === 'on' || formData.get('original_parts') === 'true'
  const fullyFunctional = formData.get('fully_functional') === 'on' || formData.get('fully_functional') === 'true'
  
  const warrantyUntilRaw = formData.get('warranty_until') as string
  const warrantyUntil = warrantyUntilRaw ? warrantyUntilRaw : null
  
  const purchasePriceStr = formData.get('purchase_price') as string
  const listingPriceStr = formData.get('listing_price') as string
  const purchasedAtStr = formData.get('purchased_at') as string
  const purchaseLocationRaw = formData.get('purchase_location') as string
  const purchaseLocation = purchaseLocationRaw?.trim() || null
  const internalNotes = formData.get('internal_notes') as string || null

  if (!modelId || !condition || !purchasePriceStr || !listingPriceStr || !purchasedAtStr) {
    return { error: 'Faltan campos obligatorios del dispositivo.' }
  }

  if (!sellerName?.trim() || !sellerPhone?.trim()) {
    return { error: 'El nombre y teléfono del vendedor son obligatorios.' }
  }

  const purchasePrice = parseFloat(purchasePriceStr)
  const listingPrice = parseFloat(listingPriceStr)
  
  if (purchasePrice < 0 || listingPrice < 0) {
    return { error: 'Los precios no pueden ser negativos.' }
  }

  let batteryHealth: number | null = batteryHealthStr ? parseInt(batteryHealthStr, 10) : null
  let batteryCycles: number | null = batteryCyclesStr ? parseInt(batteryCyclesStr, 10) : null

  // Validate limits (model supports validations assumed successful if they reached here, 
  // but let's basic validate limits)
  if (batteryHealth !== null && (batteryHealth < 0 || batteryHealth > 100)) {
    return { error: 'La salud de la batería debe estar entre 0 y 100.' }
  }
  if (batteryCycles !== null && batteryCycles < 0) {
    return { error: 'Los ciclos de carga no pueden ser negativos.' }
  }

  // 3. Register Device using RPC
  // The id depends on the request, so sending the conversion twice cannot create two devices.
  const newDeviceId = buildConvertedDeviceId(requestId)
  
  const { error: rpcError } = await supabase.rpc('register_device', {
    p_id: newDeviceId,
    p_model_id: modelId,
    p_storage: storage || null,
    p_color: color || null,
    p_imei_serial: imeiSerial,
    p_battery_health: batteryHealth,
    p_battery_cycles: batteryCycles,
    p_condition: condition,
    p_has_box: hasBox,
    p_has_cable: hasCable,
    p_has_invoice: hasInvoice,
    p_warranty_until: warrantyUntil,
    p_original_parts: originalParts,
    p_fully_functional: fullyFunctional,
    p_purchase_price: purchasePrice,
    p_listing_price: listingPrice,
    p_purchase_location: purchaseLocation,
    p_purchased_at: purchasedAtStr,
    p_status: 'available',
    p_internal_notes: internalNotes,
    p_seller_name: sellerName,
    p_seller_phone: sellerPhone,
    p_seller_location: sellerLocation
  })

  const isAlreadyConverted = rpcError?.code === '23505' && rpcError.message.includes('devices_pkey')

  if (rpcError && !isAlreadyConverted) {
    console.error('Error in register_device RPC during conversion:', rpcError)
    if (rpcError.message?.includes('duplicate key value') || rpcError.message?.includes('IMEI')) {
      return { error: 'Ya existe un dispositivo registrado con ese IMEI o número de serie.' }
    }
    return { error: 'No se pudo crear el dispositivo. Revisa los datos e inténtalo de nuevo.' }
  }

  // 4. Update Sale Request Status
  const { error: updateError } = await supabase
    .from('sale_requests')
    .update({ status: 'purchased' })
    .eq('id', requestId)

  if (updateError) {
    console.error('Error updating sale request status after device creation:', updateError)
    
    // Partial success handling
    return { 
      partialSuccess: true, 
      deviceId: newDeviceId,
      error: 'El dispositivo se creó, pero no se pudo actualizar la solicitud. Revisa el stock antes de volver a intentarlo.' 
    }
  }

  if (isAlreadyConverted) {
    return {
      partialSuccess: true,
      deviceId: newDeviceId,
      error: 'El dispositivo se creó en un intento anterior y no se ha duplicado. Revisa sus datos en el stock.'
    }
  }

  // Fully successful
  revalidatePath('/admin/solicitudes')
  revalidatePath(`/admin/solicitudes/${requestId}`)
  revalidatePath('/admin/stock')
  
  return { success: true, deviceId: newDeviceId }
}

export async function deleteSaleRequestAction(requestId: string) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== ADMIN_UUID) {
    return { error: 'No autorizado' }
  }

  // Verify request exists and fetch its status
  const { data: request, error: requestError } = await supabase
    .from('sale_requests')
    .select('status')
    .eq('id', requestId)
    .single()

  if (requestError || !request) {
    return { error: 'Solicitud no encontrada.' }
  }

  // Must not be purchased
  if (request.status === 'purchased') {
    return { error: 'No se puede eliminar una solicitud que ya ha sido convertida en compra.' }
  }

  // Fetch related images to delete from Storage
  const { data: images, error: imagesError } = await supabase
    .from('sale_request_images')
    .select('storage_path')
    .eq('request_id', requestId)

  if (imagesError) {
    console.error('Error fetching images to delete:', imagesError)
    return { error: 'Error al buscar las imágenes de la solicitud.' }
  }

  if (images && images.length > 0) {
    const paths = images.map(img => img.storage_path)
    const { error: storageError } = await supabase
      .storage
      .from('sale-request-images')
      .remove(paths)

    if (storageError) {
      console.error('Error deleting images from storage:', storageError)
      return { error: 'No se pudieron eliminar las fotos de la solicitud. La solicitud no ha sido borrada.' }
    }
  }

  // Delete the row in the DB
  const { error: deleteError } = await supabase
    .from('sale_requests')
    .delete()
    .eq('id', requestId)

  if (deleteError) {
    console.error('Error deleting sale request:', deleteError)
    return { error: 'Error al eliminar la solicitud en la base de datos.' }
  }

  revalidatePath('/admin/solicitudes')
  
  return { success: true }
}
