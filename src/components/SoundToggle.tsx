import { setSounds, useSounds } from '../lib/click'

/** Turns the click sound on and off, for this browser: a switch, with what it does beside it. */
export function SoundToggle() {
  const on = useSounds()
  return (
    <div className="flex items-center justify-between gap-4">
      <span>
        <span id="click-sounds" className="block text-sm font-medium">
          Click sounds
        </span>
        <span className="block text-xs text-faint">The game’s button click on every click</span>
      </span>
      <button
        type="button"
        onClick={() => setSounds(!on)}
        aria-pressed={on}
        aria-labelledby="click-sounds"
        className="pixel flex h-10 min-w-20 shrink-0 items-center justify-center border-2 border-edge bg-ground px-3 text-sm transition-colors hover:border-edge-hi"
      >
        <span className={on ? 'text-grass' : 'text-faint'}>{on ? 'On' : 'Off'}</span>
      </button>
    </div>
  )
}
