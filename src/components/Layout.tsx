import type { ReactNode } from 'react'
import { useStats } from '../lib/data'
import { formatAgo } from '../lib/format'
import { CopyAddress } from './CopyAddress'
import { IconsMissing } from './IconsMissing'
import { LiveBadge } from './LiveBadge'
import { Brand, MobileNav, Sidebar } from './Nav'

/**
 * A sidebar down the left on wide screens with the page centred in the space beside it; on
 * narrower ones a header with the menu button, which brings the same sidebar in from the left.
 */
export function Layout({ children }: { children: ReactNode }) {
  const { data } = useStats()
  return (
    <div className="flex min-h-dvh">
      <Sidebar />
      <div className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-6 px-4 py-5 sm:px-6 lg:py-8">
        {/* The menu button on the same side the sidebar comes from. */}
        <header className="flex items-center justify-between gap-4 lg:hidden">
          <div className="flex items-center gap-3">
            <MobileNav />
            <Brand />
          </div>
          <span className="max-[400px]:hidden">
            <LiveBadge />
          </span>
        </header>

        <main className="flex flex-1 flex-col gap-6">
          <IconsMissing />
          {children}
        </main>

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
    </div>
  )
}
