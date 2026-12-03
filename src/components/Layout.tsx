import type { ReactNode } from 'react'
import { useStats } from '../lib/data'
import { formatAgo } from '../lib/format'
import { CopyAddress } from './CopyAddress'
import { LiveBadge } from './LiveBadge'
import { Brand, MainNav, MobileNav } from './Nav'

export function Layout({ children }: { children: ReactNode }) {
  const { data } = useStats()
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-6 px-4 py-5 sm:px-6">
      <header className="flex items-center justify-between gap-4">
        <Brand />
        <div className="flex items-center gap-3">
          <span className="max-[400px]:hidden">
            <LiveBadge />
          </span>
          <span className="max-lg:hidden">
            <MainNav />
          </span>
          <span className="lg:hidden">
            <MobileNav />
          </span>
        </div>
      </header>

      <main className="flex flex-1 flex-col gap-6">{children}</main>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-edge pt-4 text-sm text-faint">
        <span>
          {!data
            ? 'Stats from the server'
            : data.online
              ? 'Live from the server'
              : `Server offline · stats as of ${formatAgo(data.updated)}`}
        </span>
        <CopyAddress className="max-w-full" />
      </footer>
    </div>
  )
}
