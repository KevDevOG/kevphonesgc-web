'use client'

import Link from 'next/link'
import { DeviceNotice, NOTICE_ACTION, NOTICE_SECONDARY_ACTION } from '@/components/public/stock/DeviceNotice'

/** The device could not be read. It may still be available, so it is not announced as missing. */
export default function DeviceError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <DeviceNotice title="No se ha podido cargar" text="Hay un problema temporal y no podemos mostrar este dispositivo. Inténtalo de nuevo en un momento.">
      <button type="button" onClick={retry} className={NOTICE_ACTION}>Reintentar</button>
      <Link href="/stock" className={NOTICE_SECONDARY_ACTION}>Ver el catálogo</Link>
    </DeviceNotice>
  )
}
