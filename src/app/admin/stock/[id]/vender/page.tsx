import { createClient } from '@/lib/supabase/server'
import { notFound, redirect } from 'next/navigation'
import { SellDeviceForm } from '@/components/admin/stock/SellDeviceForm'
import { getReservation } from '@/lib/devices/reservation'
import { AdminPageShell } from '@/components/admin/layout/AdminPageShell'

export const metadata = {
  title: 'Vender Dispositivo - Admin'
}

type PageProps = {
  params: Promise<{ id: string }>
}

export default async function SellDevicePage({ params }: PageProps) {
  const { id } = await params
  const supabase = await createClient()

  const { data: user } = await supabase.auth.getUser()
  if (!user.user || user.user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    redirect('/admin/login')
  }

  const { data: device, error } = await supabase
    .from('devices')
    .select(`
      id,
      storage,
      color,
      imei_serial,
      purchase_price,
      listing_price,
      status,
      reserved_at,
      reserved_until,
      reservation_note,
      device_models (
        category,
        name
      )
    `)
    .eq('id', id)
    .single()

  if (error || !device) {
    notFound()
  }

  const { data: clients } = await supabase
    .from('clients')
    .select('id, name, phone, location')
    .order('name', { ascending: true })

  if (device.status !== 'available') {
    redirect(`/admin/stock/${device.id}`)
  }

  const reservation = getReservation(device)

  return (
    <AdminPageShell>
      <div className="flex flex-col gap-6 lg:gap-8 w-full max-w-5xl mx-auto">
        <header className="flex flex-col gap-2">
          <a href={`/admin/stock/${device.id}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-400 hover:text-white transition-colors w-fit mb-2">
            <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            Volver al dispositivo
          </a>
          <h1 className="text-3xl lg:text-4xl font-extrabold text-white tracking-tight leading-none">
            Registrar venta
          </h1>
          <p className="text-sm text-zinc-400">
            Registra la venta del dispositivo.
          </p>
        </header>
        {reservation && (
          <div role="note" className="px-4 py-3 bg-amber-500/10 border border-amber-500/20 text-amber-300 rounded-xl text-sm">
            <p className="font-bold">{reservation.status} · {reservation.period}</p>
            {reservation.note && <p className="mt-1 whitespace-pre-wrap break-words">{reservation.note}</p>}
            <p className="mt-1 text-amber-200/80">Al registrar la venta se cerrará la reserva.</p>
          </div>
        )}
        <SellDeviceForm device={device} clients={clients || []} />
      </div>
    </AdminPageShell>
  )
}
