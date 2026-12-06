import { setSounds, useSounds } from '../lib/click'

/** Turns the click sound on and off, for this browser. */
export function SoundToggle() {
  const on = useSounds()
  return (
    <button
      type="button"
      onClick={() => setSounds(!on)}
      aria-pressed={on}
      className="pixel flex items-center justify-between gap-2 border-2 border-edge bg-panel px-3 py-1.5 text-sm text-dim transition-colors hover:border-edge-hi hover:text-ink"
    >
      Click sounds
      <span className={on ? 'text-grass' : 'text-faint'}>{on ? 'On' : 'Off'}</span>
    </button>
  )
}
