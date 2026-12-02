import { useState, type ReactNode } from 'react'
import { NavLink } from 'react-router'
import { useStats } from '../lib/data'
import { formatAgo } from '../lib/format'
import { LiveBadge } from './LiveBadge'

export const ADDRESS = 'eeg.chickensplash.dpdns.org'

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/players', label: 'Players', end: false },
  { to: '/leaderboards', label: 'Leaderboards', end: false },
  { to: '/activity', label: 'Activity', end: false },
  { to: '/map', label: 'Map', end: false },
]

export function Layout({ children }: { children: ReactNode }) {
  const { data } = useStats()
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-6 px-4 py-5 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <NavLink to="/" className="flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="pixelated size-9 border-2 border-edge" />
          <span className="leading-none">
            <span className="pixel block text-2xl font-bold">EEG</span>
            <span className="text-xs tracking-wide text-dim uppercase">Season 8 · Survival</span>
          </span>
        </NavLink>
        <div className="flex flex-wrap items-center gap-3">
          <LiveBadge />
          <nav className="flex flex-wrap gap-1.5" aria-label="Main">
            {NAV.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className="tab">
                {item.label}
              </NavLink>
            ))}
          </nav>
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
        <CopyAddress />
      </footer>
    </div>
  )
}

export function CopyAddress({ className = '' }: { className?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(ADDRESS)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <button
      type="button"
      onClick={copy}
      className={`group flex items-center gap-2 border-2 border-edge bg-ground px-3 py-1.5 text-sm transition-colors hover:border-edge-hi ${className}`}
      title="Copy the server address"
    >
      <span className="font-mono text-ink">{ADDRESS}</span>
      <span className="pixel text-xs text-grass">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  )
}
