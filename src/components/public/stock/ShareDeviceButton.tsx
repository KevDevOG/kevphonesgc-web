'use client'

import { useState } from 'react'
import { getDevicePath } from '@/lib/catalog/public-device'
import { SITE_URL } from '@/lib/seo/public-seo'

/**
 * Shares the public link of the device with the menu of the system, or copies it when there is none.
 * The visitor chooses where to send it: nothing is sent from here.
 */
export function ShareDeviceButton({ deviceId, title }: { deviceId: string; title: string }) {
  const [result, setResult] = useState<'copied' | 'manual' | null>(null)
  const url = `${SITE_URL}${getDevicePath(deviceId)}`

  const share = async () => {
    setResult(null)
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url })
        return
      } catch (error) {
        // Closing the menu is not a failure. Any other error falls back to copying.
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      setResult('copied')
    } catch {
      setResult('manual')
    }
  }

  return (
    <div className="kevphones-device-detail__share">
      <button type="button" onClick={share}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 15V4m0 0L8 8m4-4 4 4M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
        </svg>
        Compartir dispositivo
      </button>
      <p role="status">
        {result === 'copied' && 'Enlace copiado.'}
        {result === 'manual' && <>No se ha podido copiar. Este es el enlace: <span>{url}</span></>}
      </p>
    </div>
  )
}
