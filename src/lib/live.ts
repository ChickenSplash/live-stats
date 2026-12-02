import { useSyncExternalStore } from 'react'
import { unit } from './format'

type Counts = Record<string, number>

/** Someone on the server right now, with their statistics as the game holds them in memory. */
export type LivePlayer = { uuid: string; name: string; stats: Record<string, Counts> }

/**
 * Something a player did since this page opened. type is a statistic's type ("minecraft:mined"),
 * or "join", "leave", or "travel" for every kind of distance added together.
 */
export type Activity = { key: number; uuid: string; name: string; type: string; id: string; amount: number; at: number }

export type Live = { online: boolean; players: LivePlayer[]; activity: Activity[] }

/** How often to look for the server while it's down. */
const RETRY_MS = 10_000
/** More of the same from one player within this long adds to their entry instead of starting another. */
const MERGE_MS = 20_000
const KEPT = 30

const nothing: Live = { online: false, players: [], activity: [] }
let state: Live | undefined
let source: EventSource | undefined
let retry: ReturnType<typeof setTimeout> | undefined
let nextKey = 0
const listeners = new Set<() => void>()

function set(next: Live) {
  state = next
  listeners.forEach((notify) => notify())
}

function merge(stats: LivePlayer['stats'], changes: LivePlayer['stats']) {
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
 * The live-stats mod's stream (mod/), through nginx: a snapshot of everyone online, then joins,
 * leaves and each second's changed numbers. The stream being open is what "online" means.
 */
function connect() {
  let streamed = false
  const stream = new EventSource('/live/events')
  source = stream

  function on<T>(name: string, apply: (data: T, live: Live) => Partial<Live>) {
    stream.addEventListener(name, (event) => {
      streamed = true
      const live = state ?? nothing
      set({ ...live, online: true, ...apply(JSON.parse(event.data) as T, live) })
    })
  }
  on<{ players: LivePlayer[] }>('snapshot', (data) => ({ players: data.players }))
  on<LivePlayer>('join', (player, live) => ({
    players: [...live.players.filter((p) => p.uuid !== player.uuid), player],
    activity: note(live.activity, player, 'join', '', 1),
  }))
  on<{ uuid: string }>('leave', ({ uuid }, live) => {
    const player = live.players.find((p) => p.uuid === uuid)
    return {
      players: live.players.filter((p) => p.uuid !== uuid),
      activity: player ? note(live.activity, player, 'leave', '', 1) : live.activity,
    }
  })
  on<{ players: Record<string, LivePlayer['stats']> }>('update', (data, live) => {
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
    return { players, activity: log }
  })

  // EventSource only reconnects by itself in some cases, so do it by hand in all of them. A
  // stream that was working gets one quick retry before the server counts as down.
  stream.onerror = () => {
    stream.close()
    if (!streamed) set({ ...(state ?? nothing), online: false, players: [] })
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

/** Undefined until the server has answered or failed to. */
export function useLive(): Live | undefined {
  return useSyncExternalStore(subscribe, () => state)
}
