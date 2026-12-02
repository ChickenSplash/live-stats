import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { categories, type Category, type Kind } from './categories'
import { byUnitThenValue } from './format'
import { useFeed, type Live, type Player } from './live'

export type { Player }

/** What scripts/collect.mjs writes to /data/assets.json: the game's names, and what has an icon. */
type Assets = {
  labels: Record<Kind, Record<string, string>>
  icons: Record<Exclude<Kind, 'stat'>, string[]>
}

export type Stats = {
  /** Whether the Minecraft server is up, and when it was last heard from. */
  online: boolean
  updated: Date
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

function byPlayTime(a: Player, b: Player) {
  const playTime = (player: Player) => value(player, 'minecraft:custom', 'minecraft:play_time')
  return playTime(b) - playTime(a)
}

function prepare(live: Live, assets: Assets | undefined): Stats {
  const icons = {
    item: new Set(assets?.icons.item),
    entity: new Set(assets?.icons.entity),
  }
  return {
    online: live.online,
    updated: new Date(live.updated),
    players: [...live.players].sort(byPlayTime),
    label: (kind, id) => assets?.labels[kind]?.[id] ?? humanise(id),
    icon: (kind, id) => {
      if (kind === 'stat' || !icons[kind].has(id)) return undefined
      const [ns, path] = id.split(':')
      return `/data/icons/${kind}/${ns}/${path}.png`
    },
  }
}

/**
 * Every player's statistics, from the live stream alone. The names and icons to show them with
 * are fetched once; without them the page makes do with tidied-up ids.
 */
export function useStats() {
  const { live, failed } = useFeed()
  const assets = useQuery({
    queryKey: ['assets'],
    queryFn: async () => {
      const response = await fetch('/data/assets.json')
      if (!response.ok) throw new Error(`assets.json: ${response.status}`)
      return (await response.json()) as Assets
    },
    staleTime: Infinity,
  })
  const data = useMemo(() => live && prepare(live, assets.data), [live, assets.data])
  return { data, isPending: !live && !failed, isError: !live && failed }
}

export function findCategory(slug: string | undefined) {
  return categories.find((c) => c.slug === slug)
}
