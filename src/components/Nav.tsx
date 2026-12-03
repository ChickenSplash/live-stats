import { useEffect, useRef } from 'react'
import { NavLink } from 'react-router'
import { CopyAddress } from './CopyAddress'
import { LiveBadge } from './LiveBadge'

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/players', label: 'Players', end: false },
  { to: '/leaderboards', label: 'Leaderboards', end: false },
  { to: '/activity', label: 'Activity', end: false },
  { to: '/performance', label: 'Performance', end: false },
  { to: '/map', label: 'Map', end: false },
]

/** Wide enough for the whole menu in the header: Tailwind's lg. */
const WIDE = '(min-width: 64rem)'

/** The site's name and season, linking home. */
export function Brand({ onClick }: { onClick?: () => void }) {
  return (
    <NavLink to="/" className="flex items-center gap-3" onClick={onClick}>
      <img src="/favicon.svg" alt="" className="pixelated size-9 border-2 border-edge" />
      <span className="leading-none">
        <span className="pixel block text-2xl font-bold">EEG</span>
        <span className="text-xs tracking-wide whitespace-nowrap text-dim uppercase">Season 8 · Survival</span>
      </span>
    </NavLink>
  )
}

/** The menu as a row of tabs, for wide screens. */
export function MainNav() {
  return (
    <nav className="flex gap-1.5" aria-label="Main">
      {NAV.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end} className="tab">
          {item.label}
        </NavLink>
      ))}
    </nav>
  )
}

/**
 * The menu for narrower screens: a button that slides a sidebar in from the right, with the
 * pages one under another, then whether the server is up and its address. A modal dialog, so
 * focus stays inside, Escape closes it, and so does a press outside or choosing a page.
 */
export function MobileNav() {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = () => dialog.current?.close()

  // Grown wide enough for the tabs (a turned tablet, a widened window): the sidebar isn't needed.
  useEffect(() => {
    const wide = matchMedia(WIDE)
    const change = () => wide.matches && dialog.current?.close()
    wide.addEventListener('change', change)
    return () => wide.removeEventListener('change', change)
  }, [])

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        aria-label="Menu"
        aria-haspopup="dialog"
        className="grid size-10 shrink-0 place-items-center border-2 border-edge bg-panel transition-colors hover:border-edge-hi"
      >
        <Bars />
      </button>
      <dialog
        ref={dialog}
        aria-label="Menu"
        // A press on the backdrop lands on the dialog itself; one on the sidebar lands inside it.
        onClick={(event) => event.target === event.currentTarget && close()}
        className="panel fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-80 max-w-[85vw] translate-x-full p-0 text-ink transition-[translate,display,overlay] transition-discrete duration-200 ease-out backdrop:bg-black/60 open:translate-x-0 motion-reduce:transition-none starting:open:translate-x-full"
      >
        <div className="flex h-full flex-col gap-5 p-4">
          <div className="flex items-center justify-between gap-3">
            <Brand onClick={close} />
            <button
              type="button"
              onClick={close}
              aria-label="Close the menu"
              className="pixel grid size-10 shrink-0 place-items-center border-2 border-edge bg-ground text-dim transition-colors hover:border-edge-hi hover:text-ink"
            >
              ✕
            </button>
          </div>
          <nav aria-label="Main" className="flex flex-col gap-1.5 border-t-2 border-edge pt-4">
            {NAV.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} onClick={close} className="tab flex items-center justify-between py-2.5 text-base">
                {item.label}
                <span className="text-xs text-faint" aria-hidden>
                  ›
                </span>
              </NavLink>
            ))}
          </nav>
          <div className="mt-auto flex flex-col gap-2 border-t-2 border-edge pt-4">
            <LiveBadge />
            <CopyAddress className="justify-between" />
          </div>
        </div>
      </dialog>
    </>
  )
}

/** Three blocky bars. */
function Bars() {
  return (
    <span className="flex w-5 flex-col gap-1" aria-hidden>
      <span className="h-0.75 bg-ink" />
      <span className="h-0.75 bg-ink" />
      <span className="h-0.75 bg-ink" />
    </span>
  )
}
