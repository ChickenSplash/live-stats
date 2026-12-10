import { useState } from 'react'
import { useAssets } from '../lib/data'

const KEY = 'icons-notice'

/**
 * Says how to make the icons when the server has none (a fresh install: the mod can't ship the
 * game's own pictures), or when its export lacks some of the server's items (new since it was
 * made, after a Minecraft update or a new mod). Dismissed in this browser until things change:
 * a different number of missing icons brings it back. Hidden while names and icons load.
 */
export function IconsMissing() {
  const { data } = useAssets()
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(KEY))
  if (!data) return null
  const missing = data.missing ?? []
  const state = !data.jar.rendered ? 'none' : missing.length ? `missing:${missing.length}` : null
  if (!state || dismissed === state) return null
  const dismiss = () => {
    localStorage.setItem(KEY, state)
    setDismissed(state)
  }
  const examples = missing.slice(0, 3).map((id) => data.labels.item[id] ?? id)
  return (
    <section aria-label="Icons missing" className="panel flex items-start gap-4 border-gold/50! p-4 text-sm sm:p-5">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {state === 'none' ? (
          <>
            <p className="font-pixel text-base text-gold">Mojang assets missing</p>
            <p className="text-dim">
              Install the live-stats mod on your client, join any world, then press <b className="text-ink">Export icons</b> in
              the pause menu.
            </p>
          </>
        ) : (
          <>
            <p className="font-pixel text-base text-gold">Some icons missing</p>
            <p className="text-dim">
              {missing.length} of the server's items {missing.length === 1 ? 'has' : 'have'} no icon yet ({examples.join(', ')}
              {missing.length > examples.length ? ', …' : ''}), most likely new since the icons were exported. Export
              again from a client with the same Minecraft version and mods as the server, and replace the old export.
            </p>
          </>
        )}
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
