import { useEffect, useRef, type RefObject } from 'react'
import { Link } from 'react-router'
import { categories } from '../lib/categories'
import type { Stats } from '../lib/data'
import { formatAgo, formatCount, formatStat, unit } from '../lib/format'
import { useLive, type Activity } from '../lib/live'
import { Head } from './Head'
import { Icon } from './Icon'
import { Num } from './Num'
import { Section } from './Section'

const SHOWN = 10

const VERBS: Record<string, string> = {
  'minecraft:mined': 'Mined',
  'minecraft:crafted': 'Crafted',
  'minecraft:used': 'Used',
  'minecraft:broken': 'Broke',
  'minecraft:picked_up': 'Picked up',
  'minecraft:dropped': 'Dropped',
  'minecraft:killed': 'Killed',
  'minecraft:killed_by': 'Killed by',
}

/** The latest of what players have been doing, newest first, as the relay recorded it. */
export function LiveActivity({ stats }: { stats: Stats }) {
  const live = useLive()
  if (!live) return null
  return (
    <Section title="Live Activity" aside={<Link to="/activity" className="text-sm text-grass hover:underline">Full history</Link>}>
      <ActivityList rows={live.activity.slice(0, SHOWN)} stats={stats} empty="Nothing has happened yet." />
    </Section>
  )
}

/**
 * The feed's rows. One that turns up while the list is on screen flashes green and fades back,
 * as a number does when it changes (Num); a row that grows keeps its place in the list and only
 * its number flashes. Feed ids only go up, so a row is new if its id is past the highest seen:
 * rows already there when the list appeared, older ones paged in, or another player's picked
 * from the menu, all stay still.
 */
export function ActivityList({ rows, stats, empty }: { rows: Activity[]; stats: Stats; empty: string }) {
  const highest = useRef<number | null>(null)
  // After the rows' own effects, which compare against what was highest before this render.
  useEffect(() => {
    if (rows.length > 0) highest.current = Math.max(highest.current ?? 0, ...rows.map((row) => row.id))
  }, [rows])

  if (rows.length === 0) return <p className="panel px-4 py-8 text-center text-sm text-faint">{empty}</p>
  return (
    <ol className="panel flex flex-col gap-1.5 p-3 sm:p-4">
      {rows.map((entry) => (
        <li key={entry.id}>
          <Row entry={entry} stats={stats} highest={highest} />
        </li>
      ))}
    </ol>
  )
}

function Row({ entry, stats, highest }: { entry: Activity; stats: Stats; highest: RefObject<number | null> }) {
  const { what, thing, amount } = describe(entry, stats)
  const element = useRef<HTMLAnchorElement>(null)

  // Only when it first appears: arriving is the news.
  useEffect(() => {
    const seen = highest.current
    if (seen === null || entry.id <= seen) return
    const row = element.current
    row?.classList.add('arrive')
    row?.addEventListener('animationend', () => row.classList.remove('arrive'), { once: true })
  }, [entry.id, highest])

  return (
    <Link
      ref={element}
      to={`/players/${entry.name}`}
      className="flex items-center gap-2.5 border-2 border-transparent bg-raised px-2.5 py-1.5 transition-colors hover:border-edge-hi"
    >
      <Head player={entry} className="size-6" />
      <span className="pixel shrink-0">{entry.name}</span>
      <span className="flex min-w-0 flex-1 items-center gap-2 text-sm text-dim">
        <span className="shrink-0">{what}</span>
        {thing && <Icon src={thing.icon} className="size-6" />}
        {thing && <span className="truncate text-ink">{thing.label}</span>}
      </span>
      {amount && <Num className="num">{amount}</Num>}
      <time dateTime={new Date(entry.at).toISOString()} className="w-24 shrink-0 text-right text-xs text-faint max-sm:hidden">
        {formatAgo(new Date(entry.at))}
      </time>
    </Link>
  )
}

/** The words, the block, item or mob it's about (if any), and how much. */
function describe(entry: Activity, stats: Stats): { what: string; thing?: { icon?: string; label: string }; amount?: string } {
  if (entry.type === 'join') return { what: 'joined the server' }
  if (entry.type === 'leave') return { what: 'left the server' }
  if (entry.type === 'minecraft:custom') {
    const plain = unit(entry.stat) === 'count'
    return {
      what: stats.label('stat', entry.stat),
      amount: plain ? `+${formatCount(entry.amount)}` : formatStat(entry.stat, entry.amount),
    }
  }
  const kind = categories.find((c) => c.id === entry.type)?.kind ?? 'item'
  return {
    what: VERBS[entry.type] ?? 'Did',
    thing: { icon: stats.icon(kind, entry.stat), label: stats.label(kind, entry.stat) },
    amount: `×${formatCount(entry.amount)}`,
  }
}
