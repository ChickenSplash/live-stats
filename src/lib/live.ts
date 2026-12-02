import { useSyncExternalStore } from 'react'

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
 * A row of the activity feed, as the relay records it. type is a statistic's type
 * ("minecraft:mined") with stat its entry, or "join" or "leave". A row keeps growing while the
 * player keeps at it: at is when it last did.
 */
export type Activity = { id: number; uuid: string; name: string; type: string; stat: string; amount: number; at: number }

/** Everything the site knows, all of it from the one stream. */
export type Live = {
  /** Whether the Minecraft server is up. */
  online: boolean
  /** When the server was last heard from, in milliseconds since 1970. */
  updated: number
  /** Everyone who has ever played. */
  players: Player[]
  /** The latest of the feed, newest first. */
  activity: Activity[]
}

/** live is undefined until the first snapshot; failed means the stream couldn't be opened at all. */
type Feed = { live?: Live; failed: boolean }

/** How often to try again while the stream can't be opened. */
const RETRY_MS = 10_000
/** How much of the feed to hold on to; older rows are a query away. */
const KEPT = 200

let feed: Feed = { failed: false }
let source: EventSource | undefined
let retry: ReturnType<typeof setTimeout> | undefined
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

/**
 * The relay's stream (relay/), through nginx: a snapshot of every player, then joins, leaves and
 * each second's changed numbers as the live-stats mod (mod/) in the Minecraft server sees them,
 * the feed rows those make, and "offline" when the server goes away.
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

  on<Pick<Live, 'online' | 'updated' | 'players' | 'activity'>>('snapshot', (data) => data)
  on<Player>('join', (player, live) => ({
    online: true,
    players: [...live.players.filter((p) => p.uuid !== player.uuid), player],
  }))
  on<{ uuid: string; seen: number }>('leave', ({ uuid, seen }, live) => ({
    players: change(live.players, uuid, { online: false, seen }),
  }))
  on<{ players: Record<string, Player['stats']> }>('update', (data, live) => ({
    online: true,
    updated: Date.now(),
    players: live.players.map((player) => {
      const changes = data.players[player.uuid]
      return changes ? { ...player, stats: merge(player.stats, changes) } : player
    }),
  }))
  // A new row goes on top; one that's still growing is replaced where it is.
  on<Activity>('activity', (row, live) => ({
    activity: live.activity.some((a) => a.id === row.id)
      ? live.activity.map((a) => (a.id === row.id ? row : a))
      : [row, ...live.activity].slice(0, KEPT),
  }))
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

/** Everyone as of this moment, for code that isn't a component. */
export const playersNow = () => feed.live?.players ?? []

export function useFeed(): Feed {
  return useSyncExternalStore(subscribe, () => feed)
}

/** Undefined until the first snapshot arrives. */
export function useLive(): Live | undefined {
  return useFeed().live
}
