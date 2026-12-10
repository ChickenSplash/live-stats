import { useEffect, useRef } from 'react'
import { NavLink } from 'react-router'
import { ItemGlyph } from './ItemGlyph'
import { CopyAddress } from './CopyAddress'
import { LiveBadge } from './LiveBadge'
import { ScrollArea } from './Scrollbar'
import { useSite } from '../lib/site'

/** Each page and the item it's shown with, from the game's own icons (stand-ins after the first). */
const NAV = [
  { to: '/', label: 'Overview', end: true, icon: ['spyglass'] },
  { to: '/players', label: 'Players', end: false, icon: ['player_head', 'name_tag'] },
  { to: '/mobs', label: 'Mobs', end: false, icon: ['name_tag'] },
  { to: '/leaderboards', label: 'Leaderboards', end: false, icon: ['diamond'] },
  { to: '/activity', label: 'Activity', end: false, icon: ['writable_book'] },
  { to: '/chat', label: 'Chat', end: false, icon: ['oak_sign'] },
  { to: '/performance', label: 'Performance', end: false, icon: ['clock'] },
  { to: '/map', label: 'Map', end: false, icon: ['filled_map'] },
  { to: '/mods', label: 'Mods', end: false, icon: ['crafting_table'] },
]

const SETTINGS = { to: '/settings', label: 'Settings', end: false, icon: ['comparator'] }

/** Wide enough for the sidebar to stay put beside the page: Tailwind's lg. */
const WIDE = '(min-width: 64rem)'

/** The site's name and tagline, linking home. */
export function Brand({ onClick }: { onClick?: () => void }) {
  const site = useSite().data
  return (
    <NavLink to="/" className="flex items-center gap-3" onClick={onClick}>
      <img src="/favicon.svg" alt="" className="pixelated size-9" />
      <span className="leading-none">
        <span className="pixel block min-h-6 text-2xl font-bold">{site?.name}</span>
        {site?.tagline && <span className="text-xs tracking-wide whitespace-nowrap text-dim uppercase">{site.tagline}</span>}
      </span>
    </NavLink>
  )
}

/**
 * What the sidebar holds, on a wide screen and in the phone's pop-out alike: the site's name,
 * the pages one under another, then whether the server is up and its address. `close` is there
 * when it's the pop-out, which choosing a page or the ✕ shuts.
 */
function SidebarBody({ close }: { close?: () => void }) {
  const site = useSite().data
  // The Map tab only with a BlueMap to show. Settings is for everyone (the click sound); the site's own settings in it are for operators.
  const pages = [...NAV.filter((item) => item.to !== '/map' || site?.map), SETTINGS]
  return (
    <div className="flex min-h-full flex-col gap-5 p-4">
      <div className="flex items-center justify-between gap-3">
        <Brand onClick={close} />
        {close && (
          <button
            type="button"
            onClick={close}
            aria-label="Close the menu"
            className="pixel grid size-9 shrink-0 place-items-center border-2 border-edge bg-ground text-dim transition-colors hover:border-edge-hi hover:text-ink"
          >
            ✕
          </button>
        )}
      </div>
      <nav aria-label="Main" className="flex flex-col gap-1.5 border-t-2 border-edge pt-4">
        {pages.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} onClick={close} className="tab flex items-center gap-2.5 py-2">
            <ItemGlyph items={item.icon} />
            {item.label}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto flex flex-col gap-2 border-t-2 border-edge pt-4">
        <LiveBadge />
        <CopyAddress className="justify-between" />
      </div>
    </div>
  )
}

/** The sidebar that stays beside the page on wide screens; narrower ones get MobileNav. */
export function Sidebar() {
  return (
    <aside className="sticky top-0 h-dvh w-60 shrink-0 border-r-2 border-edge bg-panel max-lg:hidden">
      <ScrollArea className="h-full">
        <SidebarBody />
      </ScrollArea>
    </aside>
  )
}

/**
 * The sidebar for narrower screens: a button that slides it in from the left, where it sits on
 * wide screens. A modal dialog,
 * so focus stays inside, Escape closes it, and so does a press outside or choosing a page.
 */
export function MobileNav() {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = () => dialog.current?.close()

  // Grown wide enough for the sidebar to stay put (a turned tablet, a widened window).
  useEffect(() => {
    const wide = matchMedia(WIDE)
    const change = () => wide.matches && dialog.current?.close()
    wide.addEventListener('change', change)
    return () => wide.removeEventListener('change', change)
  }, [])

  return (
    <>
      {/* size-9 is the live badge's height beside it: a line of small text, its padding and border. */}
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        aria-label="Menu"
        aria-haspopup="dialog"
        className="grid size-9 shrink-0 place-items-center border-2 border-edge bg-panel transition-colors hover:border-edge-hi"
      >
        <Bars />
      </button>
      <dialog
        ref={dialog}
        aria-label="Menu"
        // A press on the backdrop lands on the dialog itself; one on the sidebar lands inside it.
        onClick={(event) => event.target === event.currentTarget && close()}
        className="panel fixed inset-y-0 right-auto left-0 m-0 h-dvh max-h-none w-72 overflow-hidden max-w-[85vw] -translate-x-full p-0 text-ink transition-[translate,display,overlay] transition-discrete duration-200 ease-out backdrop:bg-black/60 open:translate-x-0 motion-reduce:transition-none starting:open:-translate-x-full"
      >
        <ScrollArea className="h-full">
          <SidebarBody close={close} />
        </ScrollArea>
      </dialog>
    </>
  )
}

/** Three blocky bars. */
function Bars() {
  return (
    <span className="flex w-4.5 flex-col gap-1" aria-hidden>
      <span className="h-0.5 bg-ink" />
      <span className="h-0.5 bg-ink" />
      <span className="h-0.5 bg-ink" />
    </span>
  )
}
