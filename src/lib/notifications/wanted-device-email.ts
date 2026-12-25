import 'server-only'

import { formatEuros } from '@/lib/finance/format'
import { sendAdminEmail } from '@/lib/notifications/admin-email'

export type WantedDeviceEmailPayload = {
  requestId: string
  model: string
  storage: string | null
  color: string | null
  maxBudget: number | null
  customerName: string
}

/** The phone and the notes of the customer stay in the panel. */
export async function sendWantedDeviceAdminNotification(payload: WantedDeviceEmailPayload) {
  const { requestId, model, storage, color, maxBudget, customerName } = payload

  await sendAdminEmail({
    subject: `Nueva búsqueda — ${model}`,
    title: 'Nueva búsqueda de dispositivo',
    fields: [
      { label: 'Dispositivo', value: [model, storage, color].filter(Boolean).join(' · ') },
      { label: 'Cliente', value: customerName },
      { label: 'Presupuesto máximo', value: maxBudget !== null ? formatEuros(maxBudget) : 'Sin límite indicado' }
    ],
    action: { label: 'Ver búsquedas', path: '/admin/busquedas' },
    idempotencyKey: `wanted-device/${requestId}`
  })
}
