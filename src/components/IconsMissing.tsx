import { useState } from 'react'
import { useAssets } from '../lib/data'

const KEY = 'icons-notice'

/**
 * On a fresh install the server has no icon export, so items show as initials (or flat textures).
 * The mod can't ship the game's own pictures, so this says how to make them, until dismissed in
 * this browser. Hidden while the names and icons are still loading or couldn't be fetched.
 */
export function IconsMissing() {
  const { data } = useAssets()
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(KEY) === 'dismissed')
  if (!data || data.jar.rendered || dismissed) return null
  const dismiss = () => {
    localStorage.setItem(KEY, 'dismissed')
    setDismissed(true)
  }
  return (
    <section aria-label="Icons missing" className="panel flex items-start gap-4 border-gold/50! p-4 text-sm sm:p-5">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="font-pixel text-base text-gold">Mojang assets missing</p>
        <p className="text-dim">
          Install the live-stats mod on your client, join any world, then press <b className="text-ink">Export icons</b> in
          the pause menu.
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-dim">
          <dt>Move the export from:</dt>
          <dd className="min-w-0 break-all">
            <code className="text-ink">live-stats-icons</code> in your game folder (<code>.minecraft</code> or the
            launcher instance's folder)
          </dd>
          <dt>To:</dt>
          <dd className="min-w-0 break-all">
            <code className="text-ink">config/live-stats/icons</code> in the server's folder
          </dd>
        </dl>
        <p className="text-faint">The site picks them up within ten minutes.</p>
      </div>
      <button type="button" onClick={dismiss} className="shrink-0 border-2 border-edge-hi bg-raised px-3 py-1 hover:border-dim">
        Dismiss
      </button>
    </section>
  )
}
