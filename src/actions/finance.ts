'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { loadCashRows, loadOpeningBalance, logReadError } from '@/lib/finance/load-finance-data'
import { getCashBreakdown } from '@/lib/finance/results'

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

  // The difference is saved as a capital adjustment, so it is never calculated with an incomplete read
  let expectedCash: number
  try {
    const [opening, rows] = await Promise.all([loadOpeningBalance(supabase), loadCashRows(supabase)])
    if (!opening) {
      return { error: 'La configuración financiera no está inicializada.' }
    }
    expectedCash = getCashBreakdown(opening, rows).expectedCash
  } catch (error) {
    logReadError('finanzas', error)
    return { error: 'No se ha podido calcular el efectivo con todos los datos. No se ha registrado la conciliación. Inténtalo de nuevo.' }
  }

  const { error } = await supabase.rpc('reconcile_cash', {
    p_expected_cash: expectedCash,
    p_actual_cash: actualCash,
    p_reconciliation_date: reconciliationDate,
    p_note: note || null
  })

  if (error) {
    return { error: 'No se pudo registrar la conciliación. Inténtalo de nuevo.' }
  }

  revalidatePath('/admin/finanzas')
  revalidatePath('/admin/movimientos')
  revalidatePath('/admin')
  
  return { success: true }
}
