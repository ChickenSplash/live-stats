import { useState } from 'react'
import { useSite } from '../lib/site'

/** The server address, copied with a press; nothing if the site has none set. */
export function CopyAddress({ className = '' }: { className?: string }) {
  const [copied, setCopied] = useState(false)
  const address = useSite().data?.address
  if (!address) return null
  const copy = async () => {
    await navigator.clipboard.writeText(address)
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
      <span className="truncate font-mono text-ink">{address}</span>
      <span className="pixel shrink-0 text-xs text-grass">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  )
}
