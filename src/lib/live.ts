import { useSyncExternalStore } from 'react'
import { unit } from './format'

type Counts = Record<string, number>

export type Player = {
  uuid: string
  name: string
  online: boolean
  /** When they were last on, in milliseconds since 1970. */
  seen: number
  /** As the game keeps them: type ("minecraft:mined"), then entry ("minecraft:stone"), then count. */
  stats: Record<string, Counts>
}

/**
 * Something a player did since this page opened. type is a statistic's type ("minecraft:mined"),
 * or "join", "leave", or "travel" for every kind of distance added together.
 */
export type Activity = { key: number; uuid: string; name: string; type: string; id: string; amount: number; at: number }

/** Everything the site knows, all of it from the one stream. */
export type Live = {
  /** Whether the Minecraft server is up. */
  online: boolean
  /** When the server was last heard from, in milliseconds since 1970. */
  updated: number
  /** Everyone who has ever played. */
  players: Player[]
  activity: Activity[]
}

/** live is undefined until the first snapshot; failed means the stream couldn't be opened at all. */
type Feed = { live?: Live; failed: boolean }

/** How often to try again while the stream can't be opened. */
const RETRY_MS = 10_000
/** More of the same from one player within this long adds to their entry instead of starting another. */
const MERGE_MS = 20_000
const KEPT = 30

let feed: Feed = { failed: false }
let source: EventSource | undefined
let retry: ReturnType<typeof setTimeout> | undefined
let nextKey = 0
const listeners = new Set<() => void>()

function set(next: Feed) {
  feed = next
  listeners.forEach((notify) => notify())
}

function merge(stats: Player['stats'], changes: Player['stats']) {
  const next = { ...stats }
  for (const [type, counts] of Object.entries(changes)) next[type] = { ...next[type], ...counts }
  return next
}

// Statistics that move all the time or repeat another one, so they'd drown the feed: jumping,
// mining with a tool (the block mined says it), picking up what was just mined, and so on.
const QUIET = new Set(['minecraft:jump', 'minecraft:leave_game', 'minecraft:mob_kills', 'minecraft:drop'])
const LOUD_DAMAGE = new Set(['minecraft:damage_dealt', 'minecraft:damage_taken'])
const TOOL = /_(pickaxe|axe|shovel|hoe|sword)$|^minecraft:(shears|mace|trident)$/

/** What a changed statistic counts as in the feed, if anything. */
function activity(type: string, id: string) {
  if (type === 'minecraft:custom') {
    if (id.endsWith('_one_cm')) return { type: 'travel', id: '' }
    const kind = unit(id)
    if (kind === 'time' || QUIET.has(id) || (kind === 'damage' && !LOUD_DAMAGE.has(id))) return undefined
  }
  if (type === 'minecraft:picked_up' || (type === 'minecraft:used' && TOOL.test(id))) return undefined
  return { type, id }
}

function note(log: Activity[], player: { uuid: string; name: string }, type: string, id: string, amount: number) {
  const at = Date.now()
  const counted = type !== 'join' && type !== 'leave'
  const recent = log.findIndex((a) => a.uuid === player.uuid && a.type === type && a.id === id && at - a.at < MERGE_MS)
  if (counted && recent >= 0) {
    return log.map((a, i) => (i === recent ? { ...a, amount: a.amount + amount, at } : a))
  }
  return [{ key: nextKey++, uuid: player.uuid, name: player.name, type, id, amount, at }, ...log].slice(0, KEPT)
}

/**
 * The relay's stream (relay/), through nginx: a snapshot of every player, then joins, leaves and
 * each second's changed numbers as the live-stats mod (mod/) in the Minecraft server sees them,
 * and "offline" when the server goes away.
 */
function connect() {
  let streamed = false
  const stream = new EventSource('/live/events')
  source = stream

  function on<T>(name: string, apply: (data: T, live: Live) => Partial<Live>) {
    stream.addEventListener(name, (event) => {
      const data = JSON.parse(event.data) as T
      // Only a snapshot can start things off.
      const live = feed.live ?? (name === 'snapshot' ? { online: false, updated: 0, players: [], activity: [] } : undefined)
      if (!live) return
      streamed = true
      set({ failed: false, live: { ...live, ...apply(data, live) } })
    })
  }
  const change = (players: Player[], uuid: string, to: Partial<Player>) =>
    players.map((player) => (player.uuid === uuid ? { ...player, ...to } : player))

  on<Pick<Live, 'online' | 'updated' | 'players'>>('snapshot', (data) => data)
  on<Player>('join', (player, live) => ({
    online: true,
    players: [...live.players.filter((p) => p.uuid !== player.uuid), player],
    activity: note(live.activity, player, 'join', '', 1),
  }))
  on<{ uuid: string; seen: number }>('leave', ({ uuid, seen }, live) => {
    const player = live.players.find((p) => p.uuid === uuid)
    return {
      players: change(live.players, uuid, { online: false, seen }),
      activity: player ? note(live.activity, player, 'leave', '', 1) : live.activity,
    }
  })
  on<{ players: Record<string, Player['stats']> }>('update', (data, live) => {
    let log = live.activity
    const players = live.players.map((player) => {
      const changes = data.players[player.uuid]
      if (!changes) return player
      for (const [type, counts] of Object.entries(changes)) {
        for (const [id, n] of Object.entries(counts)) {
          const gained = n - (player.stats[type]?.[id] ?? 0)
          const what = gained > 0 ? activity(type, id) : undefined
          if (what) log = note(log, player, what.type, what.id, gained)
        }
      }
      return { ...player, stats: merge(player.stats, changes) }
    })
    return { online: true, updated: Date.now(), players, activity: log }
  })
  on<{ updated: number }>('offline', ({ updated }, live) => ({
    online: false,
    updated,
    players: live.players.map((player) => (player.online ? { ...player, online: false, seen: updated } : player)),
  }))

  // EventSource only reconnects by itself in some cases, so do it by hand in all of them, soon
  // if the stream had been working. What's on the page stays while it's away.
  stream.onerror = () => {
    stream.close()
    if (!streamed) set({ ...feed, failed: true })
    retry = setTimeout(connect, streamed ? 1000 : RETRY_MS)
  }
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  if (listeners.size === 1) connect()
  return () => {
    listeners.delete(notify)
    if (listeners.size > 0) return
    source?.close()
    clearTimeout(retry)
  }
}

export function useFeed(): Feed {
  return useSyncExternalStore(subscribe, () => feed)
}

/** Undefined until the first snapshot arrives. */
export function useLive(): Live | undefined {
  return useFeed().live
}
