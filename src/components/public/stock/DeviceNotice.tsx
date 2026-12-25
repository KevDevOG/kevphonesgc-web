import type { ReactNode } from 'react'
import { PublicHeader } from '@/components/public/PublicHeader'

/** Page of a device that cannot be shown: what happens and what to do next. */
export function DeviceNotice({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="kevphones-stock-page flex flex-col min-h-screen bg-black">
      <PublicHeader />
      <main className="flex-1 flex items-center justify-center w-full px-4 py-16 bg-[#050506] text-center">
        <div className="max-w-md">
          <h1 className="text-3xl font-bold tracking-tight text-white mb-3">{title}</h1>
          <p className="text-base text-zinc-400 mb-6">{text}</p>
          <div className="flex flex-wrap items-center justify-center gap-3">{children}</div>
        </div>
      </main>
    </div>
  )
}

export const NOTICE_ACTION = 'inline-flex min-h-12 items-center px-5 text-base font-semibold rounded-lg bg-purple-600 hover:bg-purple-500 text-white transition-colors cursor-pointer'
export const NOTICE_SECONDARY_ACTION = 'inline-flex min-h-12 items-center px-5 text-base font-medium rounded-lg border border-zinc-700 hover:border-zinc-500 text-zinc-300 hover:text-white transition-colors'
