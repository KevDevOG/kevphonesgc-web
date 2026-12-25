'use client'

import { useEffect, useState } from 'react'
import {
  getPushDevicesAction, removePushDeviceAction, savePushDeviceAction, sendTestPushAction,
  type PushDevice, type PushDevicesResult,
} from '@/actions/admin-push'

// Outside /admin, because the proxy would redirect it to the login page without a session
const WORKER_URL = '/panel-sw.js'
const SCOPE = '/admin'

/** loading, or why this device cannot turn them on, or whether they are on. */
type Status = 'loading' | 'unconfigured' | 'install' | 'unsupported' | 'denied' | 'off' | 'on'

const STATUS: Record<Status, { label: string; help: string }> = {
  loading: { label: 'Comprobando…', help: '' },
  unconfigured: { label: 'Sin configurar', help: 'Falta la clave de las notificaciones en el servidor.' },
  install: {
    label: 'Falta instalar la app',
    help: 'En el iPhone solo funcionan desde la app instalada: en Safari toca Compartir, «Añadir a pantalla de inicio», y abre el panel desde el icono nuevo. Hace falta iOS 16.4 o posterior.',
  },
  unsupported: { label: 'No disponible', help: 'Este navegador no admite notificaciones.' },
  denied: { label: 'Bloqueadas', help: 'Las notificaciones están bloqueadas para el panel. Permítelas en los ajustes del dispositivo o del navegador y vuelve a abrir esta página.' },
  off: { label: 'Desactivadas', help: 'Este dispositivo no recibe avisos.' },
  on: { label: 'Activadas', help: 'Este dispositivo recibe un aviso con cada solicitud de venta y cada búsqueda nueva.' },
}

function getObstacle(publicKey: string | null): Status | null {
  if (!publicKey) return 'unconfigured'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    // The iPad says that it is a Mac, but a Mac has no touch screen
    const isAppleMobile = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
    const isInstalled = window.matchMedia('(display-mode: standalone)').matches
    return isAppleMobile && !isInstalled ? 'install' : 'unsupported'
  }
  return Notification.permission === 'denied' ? 'denied' : null
}

async function getSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration(SCOPE)
  return await registration?.pushManager.getSubscription() ?? null
}

/** A subscription only works with the key it was made with. */
async function subscribe(publicKey: string): Promise<PushSubscription> {
  await navigator.serviceWorker.register(WORKER_URL, { scope: SCOPE, updateViaCache: 'none' })
  const { pushManager } = await navigator.serviceWorker.ready
  const options = { userVisibleOnly: true, applicationServerKey: publicKey }
  try {
    return await pushManager.subscribe(options)
  } catch (err) {
    const previous = await pushManager.getSubscription()
    if (!previous) throw err
    await previous.unsubscribe()
    return pushManager.subscribe(options)
  }
}

export function PushNotifications({ publicKey }: { publicKey: string | null }) {
  const [status, setStatus] = useState<Status>('loading')
  const [devices, setDevices] = useState<PushDevice[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null)

  /** On only if both the browser and the server have it. */
  const show = (result: PushDevicesResult) => {
    if (!result.success) throw new Error(result.error)
    setDevices(result.devices)
    setStatus(getObstacle(publicKey) ?? (result.devices.some(device => device.isCurrent) ? 'on' : 'off'))
  }

  const run = async (task: () => Promise<string | void>) => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const text = await task()
      if (text) setMessage({ text, isError: false })
    } catch (err) {
      setMessage({ text: err instanceof Error && err.message ? err.message : 'No se pudo completar. Inténtalo de nuevo.', isError: true })
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    let active = true
    const load = async () => {
      const obstacle = getObstacle(publicKey)
      const subscription = obstacle ? null : await getSubscription()
      const result = await getPushDevicesAction(subscription?.endpoint ?? null)
      if (!active) return
      if (result.success) setDevices(result.devices)
      else setMessage({ text: result.error, isError: true })
      setStatus(obstacle ?? (result.success && result.devices.some(device => device.isCurrent) ? 'on' : 'off'))
    }
    load().catch(() => {
      if (!active) return
      setStatus(getObstacle(publicKey) ?? 'off')
      setMessage({ text: 'No se pudo comprobar el estado. Recarga la página.', isError: true })
    })
    return () => { active = false }
  }, [publicKey])

  const activate = () => run(async () => {
    if (!publicKey) return
    // First of all: Safari only accepts the question as the direct answer to a tap
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') {
      setStatus(permission === 'denied' ? 'denied' : 'off')
      throw new Error('No has dado permiso para las notificaciones.')
    }
    const subscription = await subscribe(publicKey).catch(() => {
      throw new Error('El navegador no ha podido activar las notificaciones. Inténtalo de nuevo.')
    })
    const result = await savePushDeviceAction(subscription.toJSON()).catch(() => null)
    if (!result?.success) {
      await subscription.unsubscribe().catch(() => false)
      throw new Error(result?.error ?? 'No se pudo guardar este dispositivo.')
    }
    show(result)
    return 'Notificaciones activadas en este dispositivo.'
  })

  const deactivate = (device: PushDevice) => run(async () => {
    const subscription = await getSubscription()
    // Either of the two is enough to stop them: without its address, the server removes the device by itself
    const stopped = await subscription?.unsubscribe().catch(() => false)
    const result = await removePushDeviceAction(device.id, null).catch(() => null)
    if (result?.success) show(result)
    else if (stopped) setStatus('off')
    else throw new Error(result?.error ?? 'No se pudieron desactivar.')
    return 'Notificaciones desactivadas en este dispositivo.'
  })

  const revoke = (device: PushDevice) => run(async () => {
    const subscription = await getSubscription().catch(() => null)
    show(await removePushDeviceAction(device.id, subscription?.endpoint ?? null))
    return `${device.label} ya no recibirá avisos.`
  })

  const test = () => run(async () => {
    const subscription = await getSubscription()
    if (!subscription) {
      setStatus('off')
      throw new Error('Este dispositivo no está activado.')
    }
    const result = await sendTestPushAction(subscription.endpoint)
    if (!result.success) throw new Error(result.error)
    return 'Prueba enviada. Debería aparecer en unos segundos.'
  })

  const current = devices.find(device => device.isCurrent)
  const others = devices.filter(device => !device.isCurrent)
  const buttonClass = 'font-bold text-[14px] px-5 py-3 rounded-xl border transition-all disabled:opacity-50'
  const primaryClass = `${buttonClass} bg-[#7a32d4]/10 hover:bg-[#7a32d4]/20 border-[#7a32d4]/30 text-[#d7baff]`
  const secondaryClass = `${buttonClass} bg-transparent hover:bg-white/5 border-[#1F1F24] text-zinc-300`

  return (
    <section id="notificaciones" aria-labelledby="push-title" className="bg-[#0B0B0E] border border-[#1F1F24] rounded-2xl p-5 md:p-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="push-title" className="text-[16px] font-extrabold text-white tracking-tight flex items-center gap-2">
          <span aria-hidden="true" className="material-symbols-outlined text-[20px] text-[#7a32d4]">notifications</span>
          Notificaciones en este dispositivo
        </h3>
        <span
          role="status"
          data-push-status={status}
          className={`text-[12px] font-bold px-3 py-1 rounded-full border ${status === 'on'
            ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30'
            : 'text-zinc-300 bg-white/5 border-[#2b2b36]'}`}
        >
          {STATUS[status].label}
        </span>
      </div>

      {STATUS[status].help && <p className="text-[13px] font-medium text-zinc-400">{STATUS[status].help}</p>}

      {status === 'off' && (
        <button type="button" onClick={activate} disabled={busy} className={primaryClass}>Activar notificaciones</button>
      )}
      {status === 'on' && current && (
        <div className="flex flex-col sm:flex-row gap-3">
          <button type="button" onClick={test} disabled={busy} className={primaryClass}>Enviar notificación de prueba</button>
          <button type="button" onClick={() => deactivate(current)} disabled={busy} className={secondaryClass}>Desactivar notificaciones</button>
        </div>
      )}

      {message && (
        <p role="alert" className={`text-[13px] font-bold ${message.isError ? 'text-red-400' : 'text-[#d7baff]'}`}>{message.text}</p>
      )}

      {others.length > 0 && (
        <div className="border-t border-[#1F1F24] pt-4 flex flex-col gap-3">
          <h4 className="text-[13px] font-bold text-white">Otros dispositivos activados</h4>
          <ul className="flex flex-col gap-3">
            {others.map(device => (
              <li key={device.id} className="flex items-center justify-between gap-3 text-[13px] text-zinc-300">
                <span>
                  {device.label}
                  <span className="text-zinc-500"> · desde el {new Date(device.createdAt).toLocaleDateString('es-ES')}</span>
                </span>
                <button
                  type="button"
                  onClick={() => revoke(device)}
                  disabled={busy}
                  aria-label={`Quitar ${device.label}`}
                  className="font-bold text-red-400 hover:text-red-300 px-3 py-2 disabled:opacity-50"
                >
                  Quitar
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
