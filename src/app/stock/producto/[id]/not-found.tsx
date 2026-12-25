import type { Metadata } from 'next'
import Link from 'next/link'
import { DeviceNotice, NOTICE_ACTION } from '@/components/public/stock/DeviceNotice'

export const metadata: Metadata = {
  title: { absolute: 'Producto no disponible | KevPhonesGC' },
  description: 'Consulta los dispositivos disponibles en KevPhonesGC.',
}

/** The same answer for any device out of the public stock, without saying why. */
export default function DeviceNotAvailable() {
  return (
    <DeviceNotice title="Producto no disponible" text="Este dispositivo no está en el catálogo. Consulta los que hay disponibles ahora.">
      <Link href="/stock" className={NOTICE_ACTION}>Ver el catálogo</Link>
    </DeviceNotice>
  )
}
