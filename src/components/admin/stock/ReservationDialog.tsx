'use client'

import { useEffect, useRef, useState } from 'react'
import { releaseDeviceAction, reserveDeviceAction } from '@/actions/devices'
import { STOCK_CHANGE_UNCONFIRMED_ERROR } from '@/lib/devices/device-edit'
import { getCanaryDay, getReservation, RESERVATION_NOTE_MAX, type DeviceReservation } from '@/lib/devices/reservation'

type Props = {
  device: DeviceReservation & { id: string }
  title: string
  onClose: () => void
}

const inputClass = 'bg-[#121217] border border-[#1F1F24] text-white text-[16px] rounded-xl px-4 py-2.5 outline-none focus:border-[#7a32d4]/50 focus:ring-1 focus:ring-[#7a32d4]/50 transition-all [color-scheme:dark]'
const cancelClass = 'min-h-11 bg-transparent hover:bg-[#1F1F24] text-white font-semibold text-sm px-4 py-2.5 rounded-xl transition-colors disabled:opacity-50'
const actionClass = 'min-h-11 bg-[#7a32d4]/10 hover:bg-[#7a32d4]/20 border border-[#7a32d4]/30 text-[#d7baff] font-bold text-sm px-4 py-2.5 rounded-xl transition-colors disabled:opacity-50'

/** Reserves a device in stock or, if it is already reserved, releases its reservation. */
export function ReservationDialog({ device, title, onClose }: Props) {
  const reservation = getReservation(device)
  const [until, setUntil] = useState('')
  const [note, setNote] = useState('')
  const [pending, setPending] = useState<'reserve' | 'publish' | 'hide' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const savingRef = useRef(false)

  // On the window: the focus leaves the dialog while its buttons are disabled
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !savingRef.current) onClose() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const run = async (kind: 'reserve' | 'publish' | 'hide') => {
    if (savingRef.current) return
    savingRef.current = true
    setPending(kind)
    setError(null)
    try {
      const res = kind === 'reserve'
        ? await reserveDeviceAction(device.id, until, note)
        : await releaseDeviceAction(device.id, device.reserved_at!, kind === 'publish')
      if (!res.error) return onClose()
      setError(res.error)
    } catch {
      setError(STOCK_CHANGE_UNCONFIRMED_ERROR)
    }
    savingRef.current = false
    setPending(null)
  }

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="reservation-title"
        onSubmit={event => { event.preventDefault(); if (!reservation) run('reserve') }}
        className="bg-[#0B0B0E] border border-[#1F1F24] rounded-2xl p-6 w-full max-w-md flex flex-col gap-5 shadow-2xl my-auto"
      >
        <div>
          <h3 id="reservation-title" className="text-lg font-bold text-white mb-2">{reservation ? 'Liberar reserva' : 'Reservar dispositivo'}</h3>
          <p className="text-sm text-zinc-400">
            <span className="font-bold text-zinc-300">{title}</span>
            {reservation ? ' dejará de estar reservado. Elige si vuelve al catálogo público.' : ' seguirá en stock, oculto en el catálogo público hasta que liberes la reserva.'}
          </p>
        </div>

        {reservation ? (
          <div className="bg-[#121217] border border-[#1F1F24] rounded-xl p-4 flex flex-col gap-1.5 text-sm text-zinc-300">
            <span className={reservation.expired ? 'font-semibold text-red-400' : 'font-semibold'}>{reservation.status} · {reservation.period}</span>
            {reservation.note && <span className="text-zinc-400 whitespace-pre-wrap break-words">{reservation.note}</span>}
          </div>
        ) : (
          <>
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-zinc-400">
              Vence el (opcional)
              <input autoFocus type="date" min={getCanaryDay()} value={until} onChange={event => setUntil(event.target.value)} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-zinc-400">
              Nota interna (opcional)
              <textarea rows={3} maxLength={RESERVATION_NOTE_MAX} value={note} onChange={event => setNote(event.target.value)} className={inputClass} />
            </label>
            <p className="text-[13px] text-zinc-500">Al vencer no se libera sola: aparecerá como vencida hasta que decidas qué hacer.</p>
          </>
        )}

        {error && (
          <div role="alert" className="bg-red-500/10 border border-red-500/20 text-red-400 text-sm p-3 rounded-lg font-medium">{error}</div>
        )}

        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" autoFocus={!!reservation} onClick={onClose} disabled={!!pending} className={cancelClass}>Cancelar</button>
          {reservation ? (
            <>
              <button type="button" onClick={() => run('hide')} disabled={!!pending} className={actionClass}>{pending === 'hide' ? 'Liberando...' : 'Liberar y dejar oculto'}</button>
              <button type="button" onClick={() => run('publish')} disabled={!!pending} className={actionClass}>{pending === 'publish' ? 'Publicando...' : 'Liberar y publicar'}</button>
            </>
          ) : (
            <button type="submit" disabled={!!pending} className={actionClass}>{pending ? 'Reservando...' : 'Reservar'}</button>
          )}
        </div>
      </form>
    </div>
  )
}
