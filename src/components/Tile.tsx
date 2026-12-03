import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Num } from './Num'

/**
 * A headline figure: a label, a big number that flashes when it changes, and optionally a line
 * under it and a meter. A link when given `to`, a toggle button when given `onPress`.
 */
export function Tile(props: {
  label: string
  value: string
  /** Keeps the number from flashing when the same tile comes to show something else. */
  slot?: string
  aside?: ReactNode
  detail?: ReactNode
  /** How full the meter is, 0 to 1, and its colour. */
  meter?: { fill: number; colour: string }
  to?: string
  onPress?: () => void
  pressed?: boolean
  /** Inside another panel: a plain raised box rather than a panel of its own. */
  inset?: boolean
}) {
  const { label, value, slot, aside, detail, meter, to, onPress, pressed, inset } = props
  const className = `flex min-w-0 flex-col gap-1 p-3 text-left transition-colors hover:border-edge-hi ${
    inset ? 'border-2 border-edge bg-raised' : 'panel'
  } ${pressed ? 'border-grass! hover:border-grass shadow-[inset_0_-3px_0_var(--color-grass-dim)]' : ''}`
  const body = (
    <>
      <span className="flex items-center justify-between gap-2 text-xs text-dim">
        {label}
        {aside}
      </span>
      <span className="num truncate text-2xl">
        <Num key={slot}>{value}</Num>
      </span>
      {detail && <span className="mb-2 text-xs leading-snug text-faint">{detail}</span>}
      {meter && (
        // Pushed to the bottom, so the meters of a row of tiles line up whatever is above them.
        <span className="mt-auto block h-2.5 bg-ground" aria-hidden>
          <span
            className="blocks block h-full transition-[width] duration-500"
            style={{ width: `${Math.max(2, meter.fill * 100)}%`, backgroundColor: meter.colour }}
          />
        </span>
      )}
    </>
  )
  if (to) {
    return (
      <Link to={to} className={className}>
        {body}
      </Link>
    )
  }
  if (onPress) {
    return (
      <button type="button" onClick={onPress} aria-pressed={pressed} className={className}>
        {body}
      </button>
    )
  }
  return <div className={className}>{body}</div>
}
