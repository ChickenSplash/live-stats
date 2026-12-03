import { useState } from 'react'

export const ADDRESS = 'eeg.chickensplash.dpdns.org'

/** The server address, copied with a press. */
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
      <span className="truncate font-mono text-ink">{ADDRESS}</span>
      <span className="pixel shrink-0 text-xs text-grass">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  )
}
