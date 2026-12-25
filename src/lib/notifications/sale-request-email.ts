import 'server-only'

import { formatEuros } from '@/lib/finance/format'
import { sendAdminEmail } from '@/lib/notifications/admin-email'

export type SaleRequestEmailPayload = {
  requestId: string
  modelName: string
  storage: string | null
  color: string | null
  estimatedMin: number | null
  estimatedMax: number | null
  customerName: string
  customerLocation: string | null
}

export async function sendSaleRequestAdminNotification(payload: SaleRequestEmailPayload) {
  const { requestId, modelName, storage, color, estimatedMin, estimatedMax, customerName, customerLocation } = payload

  await sendAdminEmail({
    subject: `Nueva solicitud de venta — ${modelName}`,
    title: 'Nueva solicitud de venta',
    fields: [
      { label: 'Dispositivo', value: [modelName, storage, color].filter(Boolean).join(' · ') },
      { label: 'Cliente', value: customerName },
      ...(customerLocation ? [{ label: 'Ubicación', value: customerLocation }] : []),
      {
        label: 'Valoración',
        value: estimatedMin !== null && estimatedMax !== null
          ? `${formatEuros(estimatedMin)} – ${formatEuros(estimatedMax)}`
          : 'Sin estimación'
      }
    ],
    action: { label: 'Ver solicitud', path: `/admin/solicitudes/${requestId}` },
    idempotencyKey: `sale-request/${requestId}`
  })
}
