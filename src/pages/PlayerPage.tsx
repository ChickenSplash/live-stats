import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { Head } from '../components/Head'
import { Icon } from '../components/Icon'
import { InventoryView } from '../components/InventoryView'
import { OnlineDot } from '../components/LiveBadge'
import { Num } from '../components/Num'
import { Rank } from '../components/Rank'
import { Notice } from '../components/Section'
import { Tile } from '../components/Tile'
import { categories } from '../lib/categories'
import { findCategory, iconUrl, ranking, useAssets, value, type Player, type Stats } from '../lib/data'
import { byUnitThenValue, formatAgo, formatStat } from '../lib/format'
import { headlines, playTime } from '../lib/highlights'
import { CategoryTabs } from './Leaderboards'
import { NotFound } from './NotFound'

export function PlayerPage({ stats }: { stats: Stats }) {
  const name = useParams().name?.toLowerCase()
  const player = stats.players.find((p) => p.name.toLowerCase() === name)
  if (!player) return <NotFound what="player" />
  return <Profile key={player.uuid} stats={stats} player={player} />
}

function Profile({ stats, player }: { stats: Stats; player: Player }) {
  const [params] = useSearchParams()
  const [filter, setFilter] = useState('')
  const { data: assets } = useAssets()
  const category = findCategory(params.get('tab') ?? undefined) ?? categories[0]
  // Older links name only a statistics tab.
  const view = params.get('view') ?? (params.has('tab') ? 'stats' : 'inventory')

  // 1-based, or 0 when the player has none of it.
  const place = (score: (p: Player) => number) => ranking(stats.players, score).findIndex((row) => row.player.uuid === player.uuid) + 1

  const label = (id: string) => stats.label(category.kind, id)
  const rows = Object.entries(player.stats[category.id] ?? {})
    .map(([id, n]) => ({ id, n }))
    .filter(({ id, n }) => n > 0 && label(id).toLowerCase().includes(filter.trim().toLowerCase()))
    .sort(byUnitThenValue)
  const playTimePlace = place(playTime.score)

  return (
    <>
      <section className="panel flex flex-wrap items-center gap-5 p-5 sm:p-6">
        <Head player={player} className="size-20 border-2 border-edge sm:size-24" />
        <div className="min-w-0 flex-1">
          <h1 className="pixel flex items-center gap-3 text-4xl font-bold sm:text-5xl">
            <span className="truncate">{player.name}</span>
            <OnlineDot uuid={player.uuid} />
          </h1>
          <p className="mt-1 text-sm text-dim">
            {player.online ? 'Online now' : `Seen ${formatAgo(new Date(player.seen))}`}
            {playTimePlace > 0 && ` · #${playTimePlace} of ${stats.players.length} by play time`}
          </p>
        </div>
      </section>

      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {headlines.map((h) => {
          const n = h.score(player)
          const p = n > 0 ? place(h.score) : 0
          return (
            <li key={h.label} className="grid">
              <Tile
                label={h.label}
                to={h.to}
                value={h.format(n)}
                slot={player.uuid}
                aside={p > 0 && <Rank place={p} className="h-6 min-w-6 text-xs" />}
              />
            </li>
          )
        })}
      </ul>

      <nav className="grid grid-cols-2 gap-1.5 sm:max-w-md" aria-label="Player">
        {VIEWS.map((v) => (
          <Link
            key={v.id}
            to={`?view=${v.id}`}
            replace
            className="tab flex items-center justify-center gap-2 py-2"
            aria-current={v.id === view ? 'page' : undefined}
          >
            <img src={iconUrl('item', `minecraft:${v.icon}`, assets)} alt="" className="size-5" />
            {v.name}
          </Link>
        ))}
      </nav>

      {view === 'inventory' ? (
        <InventoryView inventory={player.inventory} stats={stats} online={player.online} />
      ) : (
        <section className="flex flex-col gap-3">
          <CategoryTabs current={category} to={(c) => `?view=stats&tab=${c.slug}`} />
          <div className="panel flex flex-col gap-3 p-3 sm:p-4">
            <label>
              <span className="sr-only">Filter statistics</span>
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={`Search ${category.name.toLowerCase()}`}
                className="w-full border-2 border-edge bg-ground px-2.5 py-1.5 text-sm placeholder:text-faint focus:border-grass focus:outline-none sm:max-w-xs"
              />
            </label>
            {rows.length === 0 ? (
              <Notice title={filter ? 'No match' : 'Nothing yet'} />
            ) : (
              <ul className="grid gap-1.5 md:grid-cols-2">
                {rows.map(({ id, n }) => (
                  <li key={id}>
                    <Link
                      to={`/leaderboards/${category.slug}?stat=${encodeURIComponent(id)}`}
                      className="flex items-center gap-3 border-2 border-transparent bg-raised px-2.5 py-1.5 transition-colors hover:border-edge-hi"
                    >
                      {category.kind !== 'stat' && <Icon src={stats.icon(category.kind, id)} className="size-7" />}
                      <span className="min-w-0 flex-1 truncate text-sm">{label(id)}</span>
                      <Num key={`${player.uuid}/${category.id}`} className="num">
                        {formatStat(id, n)}
                      </Num>
                      <Rank place={place((p) => value(p, category.id, id))} className="h-6 min-w-6 text-xs" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </>
  )
}

const VIEWS = [
  { id: 'inventory', name: 'Inventory', icon: 'chest' },
  { id: 'stats', name: 'Statistics', icon: 'book' },
]
