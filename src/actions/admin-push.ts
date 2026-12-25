'use server'

import { headers } from 'next/headers'
import { verifyAdmin } from '@/lib/auth/admin'
import { sendPush } from '@/lib/notifications/admin-push'
import { getDeviceLabel, parsePushSubscription } from '@/lib/notifications/push-subscription'
import { createClient } from '@/lib/supabase/server'

const MAX_DEVICES = 10
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UNAUTHORIZED = 'Tu sesión ha caducado. Vuelve a entrar en el panel.'

export type PushDevice = { id: string; label: string; createdAt: string; isCurrent: boolean }
export type PushDevicesResult = { success: true; devices: PushDevice[] } | { success: false; error: string }

/** With the session of the administrator, so the rules of the database also apply. */
async function readDevices() {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('admin_push_subscriptions')
    .select('id, endpoint, p256dh, auth, device_label, created_at')
    .order('created_at')
  if (error) console.error('[admin-push] Could not read the devices:', error.code)
  return { supabase, rows: error ? null : data }
}

async function listDevices(endpoint: string | null): Promise<PushDevicesResult> {
  const { rows } = await readDevices()
  if (!rows) return { success: false, error: 'No se pudieron consultar los dispositivos.' }
  return {
    success: true,
    devices: rows.map(row => ({ id: row.id, label: row.device_label, createdAt: row.created_at, isCurrent: row.endpoint === endpoint })),
  }
}

/** endpoint: the address of this browser, or null if it has none. */
export async function getPushDevicesAction(endpoint: string | null): Promise<PushDevicesResult> {
  if (!(await verifyAdmin()).isAuthorized) return { success: false, error: UNAUTHORIZED }
  return listDevices(endpoint)
}

export async function savePushDeviceAction(input: unknown): Promise<PushDevicesResult> {
  if (!(await verifyAdmin()).isAuthorized) return { success: false, error: UNAUTHORIZED }

  const target = parsePushSubscription(input)
  if (!target) return { success: false, error: 'Este navegador no ha dado una dirección de avisos válida.' }

  const { supabase, rows } = await readDevices()
  if (!rows) return { success: false, error: 'No se pudieron consultar los dispositivos.' }
  if (rows.length >= MAX_DEVICES && !rows.some(row => row.endpoint === target.endpoint)) {
    return { success: false, error: `Ya hay ${MAX_DEVICES} dispositivos. Quita uno antes de añadir otro.` }
  }

  const label = getDeviceLabel((await headers()).get('user-agent') ?? '')
  const { error } = await supabase
    .from('admin_push_subscriptions')
    .upsert({ ...target, device_label: label }, { onConflict: 'endpoint' })
  if (error) {
    console.error('[admin-push] Could not save the device:', error.code)
    return { success: false, error: 'No se pudo guardar este dispositivo.' }
  }
  return listDevices(target.endpoint)
}

export async function removePushDeviceAction(id: string, endpoint: string | null): Promise<PushDevicesResult> {
  if (!(await verifyAdmin()).isAuthorized) return { success: false, error: UNAUTHORIZED }
  if (typeof id !== 'string' || !UUID_REGEX.test(id)) return { success: false, error: 'Dispositivo no válido.' }

  const supabase = await createClient()
  const { error } = await supabase.from('admin_push_subscriptions').delete().eq('id', id)
  if (error) {
    console.error('[admin-push] Could not remove the device:', error.code)
    return { success: false, error: 'No se pudo quitar el dispositivo.' }
  }
  return listDevices(endpoint)
}

/** Only to the device that asks for it, and only if it is one of the saved ones. */
export async function sendTestPushAction(endpoint: string): Promise<{ success: boolean; error?: string }> {
  if (!(await verifyAdmin()).isAuthorized) return { success: false, error: UNAUTHORIZED }

  const { supabase, rows } = await readDevices()
  const device = rows?.find(row => row.endpoint === endpoint)
  if (!device) return { success: false, error: 'Este dispositivo no está activado.' }

  const result = await sendPush(device, {
    title: 'Notificación de prueba',
    body: 'Los avisos funcionan en este dispositivo.',
    path: '/admin/configuracion',
    tag: 'test',
  })
  if (result === 'sent') return { success: true }
  if (result === 'expired') {
    await supabase.from('admin_push_subscriptions').delete().eq('id', device.id)
    return { success: false, error: 'La activación había caducado. Desactiva y vuelve a activar las notificaciones.' }
  }
  return { success: false, error: 'No se pudo enviar la prueba. Inténtalo de nuevo en unos minutos.' }
}
