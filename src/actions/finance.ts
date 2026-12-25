'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { loadCashRows, loadOpeningBalance, logReadError } from '@/lib/finance/load-finance-data'
import { getCashBreakdown, isSameAmount, type CashBreakdown } from '@/lib/finance/results'

export async function updateFinancialSettings(formData: FormData) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    return { error: 'No autorizado' }
  }

  const openingCashStr = formData.get('opening_cash') as string
  const openingDate = formData.get('opening_date') as string

  if (!openingCashStr || !openingDate) {
    return { error: 'Faltan campos obligatorios.' }
  }

  const openingCash = parseFloat(openingCashStr)
  if (isNaN(openingCash) || openingCash < 0) {
    return { error: 'El efectivo inicial debe ser un número válido mayor o igual a 0.' }
  }

  const { error } = await supabase
    .from('financial_settings')
    .update({
      opening_cash: openingCash,
      opening_date: openingDate
    })
    .eq('id', 1)

  if (error) {
    return { error: 'No se pudo guardar la configuración. Inténtalo de nuevo.' }
  }

  revalidatePath('/admin/finanzas')
  revalidatePath('/admin')
  
  return { success: true }
}

/**
 * Saves a cash count. `expected_cash` is the calculated cash the administrator was looking at: if it
 * is no longer the current one nothing is saved, and the new figures go back to be confirmed.
 */
export async function registerReconciliation(formData: FormData) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    return { error: 'No autorizado' }
  }

  const actualCashStr = formData.get('actual_cash') as string
  const reconciliationDate = formData.get('reconciliation_date') as string
  const note = (formData.get('note') as string || '').trim()

  if (!actualCashStr || !reconciliationDate) {
    return { error: 'Faltan campos obligatorios.' }
  }

  const actualCash = parseFloat(actualCashStr)
  if (isNaN(actualCash) || actualCash < 0) {
    return { error: 'El efectivo real debe ser un número válido mayor o igual a 0.' }
  }

  // A page opened before this check existed does not send it
  const seenCash = parseFloat(formData.get('expected_cash') as string)
  if (!Number.isFinite(seenCash)) {
    return { error: 'Esta página está desactualizada. No se ha registrado la conciliación. Recarga la página y vuelve a intentarlo.' }
  }

  // The difference is saved as a capital adjustment, so it is never calculated with an incomplete read
  let breakdown: CashBreakdown
  try {
    const [opening, rows] = await Promise.all([loadOpeningBalance(supabase), loadCashRows(supabase)])
    if (!opening) {
      return { error: 'La configuración financiera no está inicializada.' }
    }
    breakdown = getCashBreakdown(opening, rows)
  } catch (error) {
    logReadError('finanzas', error)
    return { error: 'No se ha podido calcular el efectivo con todos los datos. No se ha registrado la conciliación. Inténtalo de nuevo.' }
  }

  if (!isSameAmount(breakdown.expectedCash, seenCash)) {
    return { changed: breakdown }
  }

  // A sale, purchase or expense saved from here on is not in this count: the reads above and this
  // write are not one transaction
  const { error } = await supabase.rpc('reconcile_cash', {
    p_expected_cash: breakdown.expectedCash,
    p_actual_cash: actualCash,
    p_reconciliation_date: reconciliationDate,
    p_note: note || null
  })

  if (error) {
    // Without a database code the answer was lost, and the count may have been saved
    return { error: error.code
      ? 'No se pudo registrar la conciliación. Inténtalo de nuevo.'
      : 'Se ha perdido la conexión y no se sabe si la conciliación se ha registrado. Recarga la página y revisa el historial antes de repetirla.' }
  }

  revalidatePath('/admin/finanzas')
  revalidatePath('/admin/movimientos')
  revalidatePath('/admin')
  
  return { success: true }
}
