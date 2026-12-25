'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import type { CashBreakdown } from '@/lib/finance/results'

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

const AMOUNT = /^\d+(\.\d{1,2})?$/
/** Limit of cash_reconciliations.actual_cash: numeric(12,2). */
const MAX_CASH = 9_999_999_999.99

type ReconciliationResult =
  | { status: 'registered'; repeated: boolean }
  | { status: 'changed'; breakdown: CashBreakdown; reconciliations: number }

/**
 * Saves a cash count. Calculating the cash, comparing it with the one on screen and saving the count
 * and its adjustment happen in one transaction inside reconcile_cash (migration 071).
 *
 * `attempt_id` identifies the attempt: sending it again returns the original result. If the cash or
 * the number of counts is not the one on screen nothing is saved, and the current figures go back to
 * be confirmed.
 */
export async function registerReconciliation(formData: FormData) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    return { error: 'No autorizado' }
  }

  const actualCash = (formData.get('actual_cash') as string || '').trim()
  const reconciliationDate = formData.get('reconciliation_date') as string
  const note = (formData.get('note') as string || '').trim()

  if (!actualCash || !reconciliationDate) {
    return { error: 'Faltan campos obligatorios.' }
  }

  if (!AMOUNT.test(actualCash) || Number(actualCash) > MAX_CASH) {
    return { error: 'El efectivo real debe ser un importe válido, mayor o igual a 0 y con dos decimales como máximo.' }
  }

  // A page opened with an earlier version does not send them
  const attemptId = formData.get('attempt_id') as string
  const seenCash = parseFloat(formData.get('expected_cash') as string)
  const seenReconciliations = formData.get('seen_reconciliations') as string | null
  if (!attemptId || !Number.isFinite(seenCash) || seenReconciliations === null) {
    return { error: 'Esta página está desactualizada. No se ha registrado la conciliación. Recarga la página y vuelve a intentarlo.' }
  }

  const { data, error } = await supabase.rpc('reconcile_cash', {
    p_attempt_id: attemptId,
    p_seen_cash: seenCash,
    // Empty when the page could not read the counts: the database asks for confirmation
    p_seen_reconciliations: seenReconciliations === '' ? null : Number(seenReconciliations),
    p_actual_cash: actualCash,
    p_reconciliation_date: reconciliationDate,
    p_note: note || null
  })

  if (error) {
    console.error('[finanzas] reconcile_cash failed', { code: error.code || null })
    // Without a code, or with a connection one, the answer was lost and the count may have been saved
    if (!error.code || /^(08|57P|PGRST00)/.test(error.code)) {
      return { error: 'Se ha perdido la conexión y no se sabe si la conciliación se ha registrado. Vuelve a registrarla sin cambiar los datos: si ya se guardó, no se duplicará.' }
    }
    switch (error.message) {
      case 'cash_busy':
        return { error: 'Se está guardando otra operación. No se ha registrado la conciliación. Vuelve a intentarlo en unos segundos.' }
      case 'cash_date_invalid':
        return { error: 'Solo se puede registrar con la fecha de hoy, que ya se ha actualizado. No se ha registrado la conciliación. Revísala y vuelve a registrarla.', today: error.details ?? undefined }
      case 'cash_not_configured':
        return { error: 'La configuración financiera no está inicializada.' }
      case 'cash_opening_invalid':
        return { error: 'La fecha de inicio de la configuración financiera no es válida. No se ha registrado la conciliación. Corrige la fecha de inicio y vuelve a intentarlo.' }
      case 'cash_before_opening':
        return { error: `La fecha de inicio de la configuración financiera es posterior a hoy${error.details ? ` (${error.details.split('-').reverse().join('/')})` : ''}. No se ha registrado la conciliación. Corrige la fecha de inicio o espera a ese día.` }
      case 'cash_amount_invalid':
        return { error: 'El importe o la diferencia no son válidos. No se ha registrado la conciliación.' }
      default:
        return { error: 'No se pudo registrar la conciliación. Inténtalo de nuevo.' }
    }
  }

  const result = data as ReconciliationResult
  if (result.status === 'changed') {
    return { changed: { breakdown: result.breakdown, reconciliations: result.reconciliations } }
  }

  revalidatePath('/admin/finanzas')
  revalidatePath('/admin/movimientos')
  revalidatePath('/admin')
  
  return { success: true, repeated: result.repeated }
}
