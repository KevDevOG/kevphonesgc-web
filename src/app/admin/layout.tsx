import { AdminShell } from '@/components/admin/layout/AdminShell'
import type { Metadata } from 'next'

// The installable app is only the panel: the public pages have no manifest. Its file is outside
// /admin, because the browser asks for it without cookies and the proxy would redirect it.
export const metadata: Metadata = {
  manifest: '/panel.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'KevPhones Admin',
  },
  robots: {
    index: false,
    follow: false,
    noarchive: true,
  }
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=swap"
        precedence="default"
      />
      <AdminShell>{children}</AdminShell>
    </>
  )
}
