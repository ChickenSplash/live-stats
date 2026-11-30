import { useQuery } from '@tanstack/react-query'
import { categories, type Category, type Kind } from './categories'
import { byUnitThenValue } from './format'

type Counts = Record<string, number>

export type Player = {
  uuid: string
  name: string
  /** When the server last saved this player's stats: on logout, and every autosave while online. */
  updatedAt: string
  stats: Record<string, Counts>
}

/** What scripts/collect.mjs writes to /data/stats.json. */
type StatsFile = {
  generatedAt: string
  players: Player[]
  labels: Record<Kind, Record<string, string>>
  icons: Record<Exclude<Kind, 'stat'>, string[]>
}

export type Stats = {
  generatedAt: Date
  /** Most played first. */
  players: Player[]
  label: (kind: Kind, id: string) => string
  icon: (kind: Kind, id: string) => string | undefined
}

export function value(player: Player, category: string, id: string) {
  return player.stats[category]?.[id] ?? 0
}

export function total(player: Player, category: string) {
  return Object.values(player.stats[category] ?? {}).reduce((sum, n) => sum + n, 0)
}

/** Every entry of a category any player has, with the server-wide total (n), biggest first. */
export function entries(players: Player[], category: Category) {
  const totals = new Map<string, number>()
  for (const player of players) {
    for (const [id, n] of Object.entries(player.stats[category.id] ?? {})) {
      totals.set(id, (totals.get(id) ?? 0) + n)
    }
  }
  return [...totals].map(([id, n]) => ({ id, n })).sort(byUnitThenValue)
}

/** Players with a non-zero count, highest first. */
export function ranking(players: Player[], score: (player: Player) => number) {
  return players
    .map((player) => ({ player, value: score(player) }))
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value)
}

export function humanise(id: string) {
  const name = id.includes(':') ? id.slice(id.indexOf(':') + 1) : id
  return name
    .split(/[_/]/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ')
}

function prepare(file: StatsFile): Stats {
  const icons = {
    item: new Set(file.icons.item),
    entity: new Set(file.icons.entity),
  }
  const playTime = (player: Player) => value(player, 'minecraft:custom', 'minecraft:play_time')
  return {
    generatedAt: new Date(file.generatedAt),
    players: [...file.players].sort((a, b) => playTime(b) - playTime(a)),
    label: (kind, id) => file.labels[kind]?.[id] ?? humanise(id),
    icon: (kind, id) => {
      if (kind === 'stat' || !icons[kind].has(id)) return undefined
      const [ns, path] = id.split(':')
      return `/data/icons/${kind}/${ns}/${path}.png`
    },
  }
}

export function useStats() {
  return useQuery({
    queryKey: ['stats'],
    queryFn: async () => {
      const response = await fetch('/data/stats.json')
      if (!response.ok) throw new Error(`stats.json: ${response.status}`)
      return (await response.json()) as StatsFile
    },
    select: prepare,
    // The server saves stats every few minutes, so there's no point asking more often.
    refetchInterval: 60_000,
  })
}

export function findCategory(slug: string | undefined) {
  return categories.find((c) => c.slug === slug)
}
