import { useState } from 'react'
import type { Stats } from '../lib/data'
import type { Inventory, Item } from '../lib/live'
import { Num } from './Num'
import { Notice } from './Section'
import { Tile } from './Tile'

const ARMOUR = [
  { slot: 'head', name: 'Head' },
  { slot: 'chest', name: 'Chest' },
  { slot: 'legs', name: 'Legs' },
  { slot: 'feet', name: 'Feet' },
] as const
/** The 27 slots above the hotbar, then the hotbar, as the game numbers them. */
const MAIN = Array.from({ length: 27 }, (_, i) => String(i + 9))
const HOTBAR = Array.from({ length: 9 }, (_, i) => String(i))

const whole = new Intl.NumberFormat('en-GB')
const tenth = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 })

/** "Shield" → "SHI", "Ender Pearl" → "EP": enough to tell items apart in a slot with no icon. */
function initials(name: string) {
  const words = name.split(/\s+/).filter(Boolean)
  return words.length > 1
    ? words
        .slice(0, 3)
        .map((word) => word[0])
        .join('')
    : name.slice(0, 3)
}

/** An item's name: the first line of its tooltip, which has any custom name, else the game's. */
function itemName(item: Item, stats: Stats) {
  return item.tooltip[0]?.map((run) => run.text).join('') || stats.label('item', item.id)
}

/**
 * What a player carries, laid out as the game does (armour and offhand, the inventory, then the
 * hotbar with the held slot marked), with health, food and level above. Pointing at a slot, or
 * pressing it, shows the item's tooltip beside the grid, in the game's own colours.
 */
export function InventoryView({ inventory, stats, online }: { inventory?: Inventory; stats: Stats; online: boolean }) {
  const [picked, setPicked] = useState<string>()
  const [pointed, setPointed] = useState<string>()
  if (!inventory) {
    return <Notice title="Nothing to show yet">Their inventory appears once they've been on with the stats mod running.</Notice>
  }
  const { slots } = inventory
  const held = String(inventory.selected)
  // What the panel shows: the slot pointed at, else the one pressed, else what's in hand.
  const shown = [pointed, picked, held, ...HOTBAR, ...MAIN].find((slot) => slot !== undefined && slots[slot])
  const when = online ? undefined : 'When last seen'

  const slot = (id: string, placeholder?: string) => (
    <Slot
      key={id}
      item={slots[id]}
      stats={stats}
      placeholder={placeholder}
      held={id === held && HOTBAR.includes(id)}
      picked={id === picked}
      onPoint={(on) => setPointed(on ? id : undefined)}
      onPress={() => setPicked(id === picked ? undefined : id)}
    />
  )

  return (
    <div className="flex flex-col gap-4">
      <ul className="grid grid-cols-3 gap-2" aria-label="Vitals">
        <li className="grid">
          <Tile
            label="Health"
            value={`${tenth.format(inventory.health)} / ${tenth.format(inventory.maxHealth)}`}
            detail={when ?? `${tenth.format(inventory.health / 2)} hearts`}
            meter={{
              fill: inventory.health / (inventory.maxHealth || 20),
              colour: 'var(--color-redstone)',
            }}
          />
        </li>
        <li className="grid">
          <Tile
            label="Food"
            value={`${inventory.food} / 20`}
            detail={when ?? (inventory.food >= 18 ? 'Healing' : inventory.food > 6 ? 'Fed' : 'Too hungry to sprint')}
            meter={{ fill: inventory.food / 20, colour: 'var(--color-gold)' }}
          />
        </li>
        <li className="grid">
          <Tile
            label="Level"
            value={whole.format(inventory.level)}
            detail={`${Math.floor(inventory.progress * 100)}% to level ${whole.format(inventory.level + 1)}`}
            meter={{ fill: inventory.progress, colour: 'var(--color-grass)' }}
          />
        </li>
      </ul>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]">
        <div className="panel flex flex-col gap-3 p-3 sm:p-4" onMouseLeave={() => setPointed(undefined)}>
          <div className="grid grid-cols-9 gap-1">
            <SlotLabel className="col-span-4">Armour</SlotLabel>
            <SlotLabel className="col-span-3 col-start-7 text-right">Offhand</SlotLabel>
            {ARMOUR.map(({ slot: id, name }) => slot(id, name))}
            <span className="col-span-4" />
            {slot('offhand', 'Offhand')}
          </div>
          <div className="grid grid-cols-9 gap-1">
            <SlotLabel className="col-span-9">Inventory</SlotLabel>
            {MAIN.map((id) => slot(id))}
          </div>
          <div className="grid grid-cols-9 gap-1">
            <SlotLabel className="col-span-9">Hotbar</SlotLabel>
            {HOTBAR.map((id) => slot(id))}
          </div>
        </div>
        <Details item={shown ? slots[shown] : undefined} stats={stats} held={shown === held} />
      </div>
    </div>
  )
}

function SlotLabel({ className, children }: { className: string; children: string }) {
  return <span className={`pixel text-xs text-faint ${className}`}>{children}</span>
}

function Slot(props: {
  item?: Item
  stats: Stats
  /** Shown faintly in an empty armour or offhand slot. */
  placeholder?: string
  held: boolean
  picked: boolean
  onPoint: (on: boolean) => void
  onPress: () => void
}) {
  const { item, placeholder, held, picked, onPoint } = props
  const border = picked ? 'border-grass' : held ? 'border-iron' : 'border-edge'
  return (
    <div className="relative min-w-0">
      {item ? (
        <Filled {...props} border={border} item={item} />
      ) : (
        <span className={`grid aspect-square place-items-center border-2 bg-ground/60 ${border}`} onMouseEnter={() => onPoint(false)}>
          {placeholder && <span className="truncate px-0.5 text-[9px] text-faint uppercase sm:text-[10px]">{placeholder}</span>}
        </span>
      )}
      {/*
       * The count, as the game shows it: only for two or more. It stays put whatever the slot
       * holds, so it flashes green when the number changes, and when a stack turns up, but not
       * when the page first draws.
       */}
      <span className="pixel pointer-events-none absolute right-1 bottom-0.5 text-[11px] leading-none text-ink [text-shadow:1px_1px_0_#000] sm:text-sm">
        <Num>{item && item.count > 1 ? String(item.count) : ''}</Num>
      </span>
    </div>
  )
}

function Filled({ item, stats, picked, onPoint, onPress, border }: Parameters<typeof Slot>[0] & { item: Item; border: string }) {
  const icon = stats.icon('item', item.id)
  const worn = item.damage && item.maxDamage ? 1 - item.damage / item.maxDamage : undefined
  return (
    <button
      type="button"
      aria-label={`${itemName(item, stats)}${item.count > 1 ? `, ${item.count}` : ''}`}
      aria-pressed={picked}
      onMouseEnter={() => onPoint(true)}
      onFocus={() => onPoint(true)}
      onBlur={() => onPoint(false)}
      onClick={onPress}
      className={`relative block aspect-square w-full border-2 bg-ground/60 p-[12%] transition-colors hover:border-edge-hi hover:bg-raised ${border}`}
    >
      {icon ? (
        <span className="relative block size-full">
          <img src={icon} alt="" loading="lazy" className="block size-full object-contain" />
          {item.glint && <span className="glint absolute inset-0" style={{ maskImage: `url("${icon}")` }} />}
        </span>
      ) : (
        // Nothing to draw it with (the game draws some items in code): its name, shortened.
        <span className="grid size-full place-items-center overflow-hidden bg-edge/60 text-[9px] leading-none font-semibold text-dim uppercase sm:text-[10px]">
          {initials(itemName(item, stats))}
        </span>
      )}
      {worn !== undefined && (
        <span className="absolute inset-x-[12%] bottom-[6%] h-[7%] min-h-0.5 bg-black" aria-hidden>
          <span
            className="block h-full"
            style={{
              width: `${Math.max(4, worn * 100)}%`,
              backgroundColor: `hsl(${worn * 120} 80% 50%)`,
            }}
          />
        </span>
      )}
    </button>
  )
}

/** The item's tooltip as the game shows it, with its count and wear under. */
function Details({ item, stats, held }: { item?: Item; stats: Stats; held: boolean }) {
  if (!item) return <Notice title="Empty-handed">Nothing in any slot.</Notice>
  const icon = stats.icon('item', item.id)
  const lines = item.tooltip.length > 0 ? item.tooltip : [[{ text: stats.label('item', item.id) }]]
  return (
    <section className="panel flex flex-col gap-3 p-4" aria-live="polite">
      <div className="flex items-center gap-3">
        <span className="relative block size-12 shrink-0 border-2 border-edge bg-ground/60 p-1.5">
          {icon && <img src={icon} alt="" className="block size-full object-contain" />}
          {icon && item.glint && <span className="glint absolute inset-1.5" style={{ maskImage: `url("${icon}")` }} />}
        </span>
        <div className="min-w-0">
          <h3 className="truncate text-lg font-semibold">
            <Runs runs={lines[0]} />
          </h3>
          <p className="text-xs text-dim">
            {item.count > 1 ? `${whole.format(item.count)} in the stack` : 'One'}
            {held && ' · in hand'}
          </p>
        </div>
      </div>
      {lines.length > 1 && (
        <div className="flex flex-col border-t-2 border-edge pt-3 text-sm leading-relaxed">
          {lines.slice(1).map((runs, i) => (
            // Blank lines in a tooltip are gaps between its parts.
            <p key={i} className={runs.length === 0 ? 'h-2' : ''}>
              <Runs runs={runs} />
            </p>
          ))}
        </div>
      )}
      {item.maxDamage !== undefined && item.damage !== undefined && (
        <p className="border-t-2 border-edge pt-3 text-xs text-dim">
          Durability {whole.format(item.maxDamage - item.damage)} / {whole.format(item.maxDamage)}
        </p>
      )}
    </section>
  )
}

/**
 * Tooltip text in the game's colours. Its white is the page's ink and its greys the page's, so
 * plain lines sit with the rest of the site; the coloured ones (enchantments, effects) keep theirs.
 */
function Runs({ runs }: { runs: { text: string; colour?: string; italic?: boolean }[] }) {
  const colour = (c?: string) =>
    c === undefined || c === '#ffffff' ? undefined : c === '#aaaaaa' ? 'var(--color-dim)' : c === '#555555' ? 'var(--color-faint)' : c
  return runs.map((run, i) => (
    <span key={i} style={{ color: colour(run.colour) }} className={run.italic ? 'italic' : undefined}>
      {run.text}
    </span>
  ))
}
