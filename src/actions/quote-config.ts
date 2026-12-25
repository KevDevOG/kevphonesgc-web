'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { getPriceSaveError, type PriceChangeInput } from '@/lib/quotes/base-price-review'

/**
 * Saves only the prices it receives, all of them or none. The database checks each configuration and
 * that every price is still the one the administrator was looking at.
 */
export async function saveQuoteBasePrices(changes: PriceChangeInput[]): Promise<{ success: true } | { success: false; error: string }> {
  const supabase = await createClient()

  // Authenticate admin
  const { data: user } = await supabase.auth.getUser()
  if (!user.user || user.user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    return { success: false, error: 'No autorizado' }
  }

  const { error } = await supabase.rpc('save_quote_base_prices', { p_changes: changes })

  // Also after an error: the page has to show the prices that are really saved
  revalidatePath('/admin/cotizador')

  if (error) {
    console.error('[quote-config] save_quote_base_prices failed:', { code: error.code, message: error.message, details: error.details })
    return { success: false, error: getPriceSaveError(error) }
  }

  return { success: true }
}

const ALLOWED_GLOBAL_RULES: Record<string, string[]> = {
  condition: ['sealed', 'like_new', 'good', 'marked'],
  battery: ['100', '95_99', '90_94', '85_89', '80_84', 'under_80'],
  box: ['no'],
  cable: ['no'],
  invoice: ['no'],
  warranty: ['no'],
  cycles: ['0_50', '51_150', '151_300', '301_plus']
}

export async function updateGlobalQuoteAdjustment(data: {
  ruleType: string
  ruleKey: string
  discount: number
  active: boolean
}) {
  const supabase = await createClient()

  const { data: user } = await supabase.auth.getUser()
  if (!user.user || user.user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    return { success: false, error: 'No autorizado' }
  }

  if (typeof data.active !== 'boolean') {
    return { success: false, error: 'Estado activo inválido' }
  }

  const allowedKeys = ALLOWED_GLOBAL_RULES[data.ruleType]
  if (!allowedKeys || !allowedKeys.includes(data.ruleKey)) {
    return { success: false, error: 'Regla o combinación no permitida' }
  }

  if (typeof data.discount !== 'number' || data.discount < 0 || !Number.isFinite(data.discount)) {
    return { success: false, error: 'El valor debe ser un número positivo' }
  }

  // Convert positive input to positive or negative delta
  let delta: number
  if (data.ruleType === 'condition' && data.ruleKey === 'sealed') {
    delta = Math.abs(Number(data.discount.toFixed(2)))
  } else {
    delta = -Math.abs(Number(data.discount.toFixed(2)))
  }

  // Find existing rule
  const { data: existing, error: lookupError } = await supabase
    .from('iphone_quote_adjustments')
    .select('id')
    .is('model_id', null)
    .eq('rule_type', data.ruleType)
    .eq('rule_key', data.ruleKey)
    .maybeSingle()

  if (lookupError) {
    console.error('Error looking up global rule:', lookupError)
    return { success: false, error: 'Error interno al consultar el descuento' }
  }

  if (existing) {
    const { error } = await supabase
      .from('iphone_quote_adjustments')
      .update({
        min_delta: delta,
        max_delta: delta,
        active: data.active
      })
      .eq('id', existing.id)

    if (error) {
      console.error('Error updating global rule:', error)
      return { success: false, error: 'Error al actualizar el descuento' }
    }
  } else {
    const { error } = await supabase
      .from('iphone_quote_adjustments')
      .insert({
        model_id: null,
        rule_type: data.ruleType,
        rule_key: data.ruleKey,
        min_delta: delta,
        max_delta: delta,
        active: data.active
      })

    if (error) {
      console.error('Error inserting global rule:', error)
      return { success: false, error: 'Error al guardar el descuento' }
    }
  }

  revalidatePath('/admin/cotizador')
  return { success: true }
}
