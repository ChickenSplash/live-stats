import { useEffect, useId, useRef, useState } from 'react'
import { ScrollArea } from './Scrollbar'

type Option = { value: string; label: string }

/** Longer lists than this get a search box. */
const SEARCH_FROM = 12

/**
 * A dropdown drawn like the rest of the site, since the browser's own list can't be styled.
 * Arrow keys move, Enter chooses, Escape closes, and typing searches a long list.
 */
export function Select(props: {
  /** For screen readers: what is being chosen. */
  label: string
  value: string
  options: Option[]
  onChange: (value: string) => void
  /** Which edge of the button the list lines up with. */
  align?: 'left' | 'right'
  className?: string
}) {
  const { label, value, options, onChange, align = 'left', className = '' } = props
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [active, setActive] = useState(0)

  const searchable = options.length > SEARCH_FROM
  const shown = options.filter((o) => o.label.toLowerCase().includes(filter.trim().toLowerCase()))
  const current = options.find((o) => o.value === value)

  function show() {
    setFilter('')
    setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    setOpen(true)
  }
  function close() {
    setOpen(false)
    button.current?.focus()
  }
  function choose(option: Option | undefined) {
    if (option) onChange(option.value)
    close()
  }

  // A press anywhere else closes it.
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => !box.current?.contains(event.target as Node) && setOpen(false)
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  function keys(event: React.KeyboardEvent) {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        show()
      }
      return
    }
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (move) {
      event.preventDefault()
      setActive((i) => Math.min(shown.length - 1, Math.max(0, i + move)))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(shown[active])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div ref={box} className={`relative min-w-0 ${className}`} onKeyDown={keys}>
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? ''}`}
        onClick={() => (open ? setOpen(false) : show())}
        className="flex w-full items-center justify-between gap-3 border-2 border-edge bg-ground px-2.5 py-1.5 text-left text-sm transition-colors hover:border-edge-hi aria-expanded:border-grass"
      >
        <span className="truncate">{current?.label}</span>
        <span className="pixel text-xs text-grass" aria-hidden>
          {open ? '▲' : '▼'}
        </span>
      </button>
      {open && (
        <div
          className={`absolute top-full z-20 mt-1 w-max max-w-[calc(100vw-2rem)] min-w-full border-2 border-edge-hi bg-ground shadow-lg ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {searchable && (
            <label className="block border-b-2 border-edge p-1.5">
              <span className="sr-only">Search {label.toLowerCase()}</span>
              <input
                type="search"
                autoFocus
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value)
                  setActive(0)
                }}
                placeholder={`Search ${options.length}`}
                aria-controls={id}
                aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
                className="w-full border-2 border-edge bg-panel px-2 py-1 text-sm placeholder:text-faint focus:border-grass focus:outline-none"
              />
            </label>
          )}
          <ScrollArea as="ul" ref={list} id={id} role="listbox" aria-label={label} className="max-h-72" innerClassName="p-1">
            {shown.map((option, i) => (
              <li
                key={option.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={option.value === value}
                data-active={i === active || undefined}
                onPointerMove={() => setActive(i)}
                onClick={() => choose(option)}
                className="cursor-pointer border-2 border-transparent px-2 py-1 text-sm whitespace-nowrap text-dim aria-selected:text-ink data-active:border-edge-hi data-active:bg-raised data-active:text-ink aria-selected:data-active:border-grass"
              >
                {option.label}
              </li>
            ))}
            {shown.length === 0 && <li className="px-2 py-2 text-sm text-faint">No match</li>}
          </ScrollArea>
        </div>
      )}
    </div>
  )
}
