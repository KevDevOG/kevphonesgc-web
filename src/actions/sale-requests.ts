'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'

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

const conversionErrors: Record<string, string> = {
  sale_request_not_found: 'Solicitud no encontrada.',
  sale_request_already_purchased: 'Esta solicitud ya ha sido convertida en dispositivo.',
  sale_request_used_in_trade_in: 'Esta solicitud ya se ha usado en una parte de pago.',
  sale_request_not_open: 'Esta solicitud está descartada y no se puede comprar. Vuelve a abrirla antes de continuar.',
  sale_request_invalid_price: 'Los precios no son válidos.',
  sale_request_invalid_date: 'La fecha de compra no es válida.'
}

export async function convertRequestToDeviceAction(requestId: string, formData: FormData) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== ADMIN_UUID) {
    return { error: 'No autorizado' }
  }

  // 1. Data typed by the administrator. Device and customer data are read from the request in the
  //    database, inside the same transaction.
  const purchasePriceStr = formData.get('purchase_price') as string
  const listingPriceStr = formData.get('listing_price') as string
  const purchasedAtStr = formData.get('purchased_at') as string

  if (!purchasePriceStr || !listingPriceStr || !purchasedAtStr) {
    return { error: 'Faltan campos obligatorios del dispositivo.' }
  }

  const purchasePrice = parseFloat(purchasePriceStr)
  const listingPrice = parseFloat(listingPriceStr)
  
  if (purchasePrice < 0 || listingPrice < 0) {
    return { error: 'Los precios no pueden ser negativos.' }
  }

  // 2. Create the device and close the request: both are saved or neither is
  const { data, error: rpcError } = await supabase.rpc('convert_sale_request_to_device', {
    p_sale_request_id: requestId,
    p_imei_serial: formData.get('imei_serial') as string | null,
    p_purchase_price: purchasePrice,
    p_listing_price: listingPrice,
    p_purchase_location: formData.get('purchase_location') as string | null,
    p_purchased_at: purchasedAtStr,
    p_internal_notes: formData.get('internal_notes') as string | null
  })

  const result = data?.[0]

  if (rpcError || !result) {
    const knownError = rpcError && conversionErrors[rpcError.message]
    if (knownError) return { error: knownError }

    console.error('Error in convert_sale_request_to_device RPC:', rpcError)
    if (rpcError?.code === '23505' && rpcError.message.includes('imei')) {
      return { error: 'Ya existe un dispositivo registrado con ese IMEI o número de serie.' }
    }
    return { error: 'No se pudo completar la compra y no se ha guardado ningún cambio. Revisa los datos e inténtalo de nuevo.' }
  }

  // A repeated conversion returns the existing device, with the data of the first attempt
  if (result.already_converted) {
    return {
      partialSuccess: true,
      deviceId: result.converted_device_id,
      error: 'El dispositivo se creó en un intento anterior y no se ha duplicado. Revisa sus datos en el stock.'
    }
  }

  revalidatePath('/admin/solicitudes')
  revalidatePath(`/admin/solicitudes/${requestId}`)
  revalidatePath('/admin/stock')
  
  return { success: true, deviceId: result.converted_device_id }
}

export async function deleteSaleRequestAction(requestId: string) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== ADMIN_UUID) {
    return { error: 'No autorizado' }
  }

  // The paths are lost with the request, so read them first
  const { data: images, error: imagesError } = await supabase
    .from('sale_request_images')
    .select('storage_path')
    .eq('request_id', requestId)

  if (imagesError) {
    console.error('Error fetching images to delete:', imagesError)
    return { error: 'Error al buscar las imágenes de la solicitud.' }
  }

  // The status condition is part of the deletion itself: if a purchase or a trade-in of this
  // request is finishing, the database waits for it and then deletes nothing.
  const { data: deleted, error: deleteError } = await supabase
    .from('sale_requests')
    .delete()
    .eq('id', requestId)
    .neq('status', 'purchased')
    .select('id')

  if (deleteError) {
    console.error('Error deleting sale request:', deleteError)
    return { error: 'Error al eliminar la solicitud en la base de datos.' }
  }

  if (deleted.length === 0) {
    const { data: current } = await supabase
      .from('sale_requests')
      .select('id')
      .eq('id', requestId)
      .maybeSingle()

    return {
      error: current
        ? 'No se puede eliminar una solicitud que ya ha sido convertida en compra.'
        : 'Solicitud no encontrada.'
    }
  }

  // Storage is outside the database transaction. Its files are only removed once the deletion is
  // final: a failure here can leave files without a request, but never a purchase without photos.
  const paths = images.map(img => img.storage_path)
  if (paths.length > 0) {
    const { error: storageError } = await supabase
      .storage
      .from('sale-request-images')
      .remove(paths)

    if (storageError) {
      console.error('Sale request deleted, but its photos are still in storage:', paths, storageError)
      return {
        success: true,
        warning: 'La solicitud se ha eliminado, pero no se pudieron borrar sus fotos del almacenamiento.'
      }
    }
  }

  revalidatePath('/admin/solicitudes')
  
  return { success: true }
}
