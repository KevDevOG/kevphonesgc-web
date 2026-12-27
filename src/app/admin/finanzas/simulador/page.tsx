import Link from 'next/link'
import { redirect } from 'next/navigation'
import { FinanceUnavailable } from '@/components/admin/finance/FinanceUnavailable'
import { TaxSimulator } from '@/components/admin/finance/simulator/TaxSimulator'
import { getSimulatorTab } from '@/components/admin/finance/simulator/tabs'
import { AdminPageHeader } from '@/components/admin/layout/AdminPageHeader'
import { AdminPageShell } from '@/components/admin/layout/AdminPageShell'
import { ADMIN_UUID } from '@/lib/auth/admin'
import { getCanaryDay } from '@/lib/devices/reservation'
import { logReadError } from '@/lib/finance/load-finance-data'
import { loadSimulatorLedger } from '@/lib/finance/load-simulator-data'
import type { Ledger } from '@/lib/finance/simulator'
import { createClient } from '@/lib/supabase/server'

export const metadata = {
  title: 'Simulador - Admin KevPhonesGC'
}

export default async function SimulatorPage({ searchParams }: { searchParams: Promise<{ vista?: string | string[] }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== ADMIN_UUID) redirect('/admin/login')

  let ledger: Ledger | null = null
  try {
    ledger = await loadSimulatorLedger(supabase)
  } catch (error) {
    logReadError('simulador', error)
  }

  return (
    <AdminPageShell>
      <div className="admin-simulator">
        <AdminPageHeader
          title="Simulador"
          subtitle="Qué ganaría KevPhones si estuvieras de alta como autónomo en Canarias."
          action={<Link href="/admin/finanzas" className="admin-simulator__link">Volver a Finanzas</Link>}
        />
        {ledger
          ? <TaxSimulator ledger={ledger} today={getCanaryDay()} initialTab={getSimulatorTab((await searchParams).vista)} />
          : <FinanceUnavailable retryHref="/admin/finanzas/simulador" />}
      </div>
    </AdminPageShell>
  )
}
