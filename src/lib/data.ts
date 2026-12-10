import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { categories, type Category, type Kind } from './categories'
import { byUnitThenValue } from './format'
import { useFeed, type Live, type NamedMob, type Player } from './live'

export type { NamedMob, Player }

/** What the live-stats mod builds into /data/assets.json (Assets.java): the game's names, and what has an icon. */
type Assets = {
  /** What they were built from: the client jar, the script, and when the icons were exported. */
  jar: { name: string; modified: number; script: string; rendered?: string | null }
  labels: Record<Kind, Record<string, string>>
  icons: Record<Exclude<Kind, 'stat'>, string[]>
  /** The server's items the icon export has no icon for (new since it was made); missing before 3.2.2. */
  missing?: string[]
}

export type Stats = {
  /** Whether the Minecraft server is up, and when it was last heard from. */
  online: boolean
  updated: Date
  /** Most played first. */
  players: Player[]
  /** Named mobs, dead ones included; not those whose name was taken away. */
  mobs: NamedMob[]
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

/**
 * Where an icon is served. Icons are cached for an hour (Cloudflare included), so the URL
 * carries which build of them it is: new icons show at once rather than an hour later.
 */
export function iconUrl(kind: 'item' | 'entity', id: string, assets: Assets | undefined) {
  const [ns, path] = id.split(':')
  const { modified = 0, script = '', rendered = '' } = assets?.jar ?? {}
  return `/data/icons/${kind}/${ns}/${path}.png?v=${hash(`${modified}${script}${rendered ?? ''}`)}`
}

function hash(text: string) {
  let h = 0
  for (const c of text) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0
  return (h >>> 0).toString(36)
}

/** The game's names and icons, fetched once and shared. */
export function useAssets() {
  return useQuery({
    queryKey: ['assets'],
    queryFn: async () => {
      const response = await fetch('/data/assets.json')
      if (!response.ok) throw new Error(`assets.json: ${response.status}`)
      return (await response.json()) as Assets
    },
    staleTime: Infinity,
  })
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
    mobs: live.mobs.filter((mob) => mob.named),
    label: (kind, id) => assets?.labels[kind]?.[id] ?? humanise(id),
    icon: (kind, id) => {
      if (kind === 'stat' || !icons[kind].has(id)) return undefined
      return iconUrl(kind, id, assets)
    },
  }
}

/**
 * Every player's statistics, from the live stream alone. The names and icons to show them with
 * are fetched once; without them the page makes do with tidied-up ids.
 */
export function useStats() {
  const { live, failed } = useFeed()
  const assets = useAssets()
  const data = useMemo(() => live && prepare(live, assets.data), [live, assets.data])
  return { data, isPending: !live && !failed, isError: !live && failed }
}

export function findCategory(slug: string | undefined) {
  return categories.find((c) => c.slug === slug)
}
