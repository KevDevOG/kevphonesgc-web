import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { FinancePage } from '@/components/admin/finance/FinancePage'
import { FinanceUnavailable } from '@/components/admin/finance/FinanceUnavailable'
import { AdminPageHeader } from '@/components/admin/layout/AdminPageHeader'
import { AdminPageShell } from '@/components/admin/layout/AdminPageShell'
import { getCanaryDay } from '@/lib/devices/reservation'
import { loadCashRows, loadOpeningBalance, loadReconciliations, logReadError } from '@/lib/finance/load-finance-data'
import { getCashBreakdown } from '@/lib/finance/results'

export const metadata = {
  title: 'Finanzas - Admin KevPhonesGC'
}

export default async function AdminFinancePage() {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user || user.id !== '76320352-4c29-42ad-a105-345e0b5928dd') {
    redirect('/admin/login')
  }

  const [cashResult, reconciliationsResult] = await Promise.allSettled([
    Promise.all([loadOpeningBalance(supabase), loadCashRows(supabase)]),
    loadReconciliations(supabase)
  ])
  for (const result of [cashResult, reconciliationsResult]) {
    if (result.status === 'rejected') logReadError('finanzas', result.reason)
  }

  // Without the opening balance the page would ask to configure it again, over the real one
  if (cashResult.status === 'rejected') {
    return (
      <AdminPageShell>
        <div className="admin-finance">
          <AdminPageHeader title="Finanzas" subtitle="Controla el efectivo y concilia el saldo del negocio." />
          <FinanceUnavailable retryHref="/admin/finanzas" />
        </div>
      </AdminPageShell>
    )
  }

  const [opening, rows] = cashResult.value

  return (
    <AdminPageShell>
      <FinancePage
        settings={opening ?? { opening_cash: null, opening_date: null }}
        breakdown={opening && getCashBreakdown(opening, rows)}
        reconciliations={reconciliationsResult.status === 'fulfilled' ? reconciliationsResult.value : null}
        today={getCanaryDay()}
      />
    </AdminPageShell>
  )
}
