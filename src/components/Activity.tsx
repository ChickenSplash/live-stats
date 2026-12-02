import { Link } from 'react-router'
import { categories } from '../lib/categories'
import type { Stats } from '../lib/data'
import { formatCount, formatDistance, formatStat, unit } from '../lib/format'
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
  'minecraft:dropped': 'Dropped',
  'minecraft:killed': 'Killed',
  'minecraft:killed_by': 'Killed by',
}

/** What online players are doing, newest first: only what has happened since the page opened. */
export function LiveActivity({ stats }: { stats: Stats }) {
  const live = useLive()
  if (!live) return null
  const playing = live.players.filter((p) => p.online).length

  let quiet
  if (!live.online) quiet = 'The server is offline.'
  else if (live.activity.length === 0) quiet = playing === 0 ? 'Nothing to show until someone joins.' : 'Waiting for someone to do something…'

  return (
    <Section title="Live Activity">
      {quiet && live.activity.length === 0 ? (
        <p className="panel px-4 py-8 text-center text-sm text-faint">{quiet}</p>
      ) : (
        <ol className="panel flex flex-col gap-1.5 p-3 sm:p-4" aria-live="off">
          {live.activity.slice(0, SHOWN).map((entry) => (
            <li key={entry.key}>
              <Row entry={entry} stats={stats} />
            </li>
          ))}
        </ol>
      )}
    </Section>
  )
}

function Row({ entry, stats }: { entry: Activity; stats: Stats }) {
  const { what, thing, amount } = describe(entry, stats)
  return (
    <Link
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
    </Link>
  )
}

/** The words, the block, item or mob it's about (if any), and how much. */
function describe(entry: Activity, stats: Stats): { what: string; thing?: { icon?: string; label: string }; amount?: string } {
  if (entry.type === 'join') return { what: 'joined the server' }
  if (entry.type === 'leave') return { what: 'left the server' }
  if (entry.type === 'travel') return { what: 'Travelled', amount: formatDistance(entry.amount) }
  if (entry.type === 'minecraft:custom') {
    const plain = unit(entry.id) === 'count'
    return {
      what: stats.label('stat', entry.id),
      amount: plain ? `+${formatCount(entry.amount)}` : formatStat(entry.id, entry.amount),
    }
  }
  const kind = categories.find((c) => c.id === entry.type)?.kind ?? 'item'
  return {
    what: VERBS[entry.type] ?? 'Did',
    thing: { icon: stats.icon(kind, entry.id), label: stats.label(kind, entry.id) },
    amount: `×${formatCount(entry.amount)}`,
  }
}
