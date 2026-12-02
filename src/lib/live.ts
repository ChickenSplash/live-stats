import { useSyncExternalStore } from 'react'

type Counts = Record<string, number>

/** Someone on the server right now, with their statistics as the game holds them in memory. */
export type LivePlayer = { uuid: string; name: string; stats: Record<string, Counts> }

export type Live = { online: boolean; players: LivePlayer[] }

/** How often to look for the server while it's down. */
const RETRY_MS = 10_000

let state: Live | undefined
let source: EventSource | undefined
let retry: ReturnType<typeof setTimeout> | undefined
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

/**
 * The live-stats mod's stream (mod/), through nginx: a snapshot of everyone online, then joins,
 * leaves and each second's changed numbers. The stream being open is what "online" means.
 */
function connect() {
  let streamed = false
  const stream = new EventSource('/live/events')
  source = stream

  function on<T>(name: string, apply: (data: T, players: LivePlayer[]) => LivePlayer[]) {
    stream.addEventListener(name, (event) => {
      streamed = true
      set({ online: true, players: apply(JSON.parse(event.data) as T, state?.players ?? []) })
    })
  }
  on<{ players: LivePlayer[] }>('snapshot', (data) => data.players)
  on<LivePlayer>('join', (player, players) => [...players.filter((p) => p.uuid !== player.uuid), player])
  on<{ uuid: string }>('leave', ({ uuid }, players) => players.filter((p) => p.uuid !== uuid))
  on<{ players: Record<string, LivePlayer['stats']> }>('update', (data, players) =>
    players.map((p) => (data.players[p.uuid] ? { ...p, stats: merge(p.stats, data.players[p.uuid]) } : p)),
  )

  // EventSource only reconnects by itself in some cases, so do it by hand in all of them. A
  // stream that was working gets one quick retry before the server counts as down.
  stream.onerror = () => {
    stream.close()
    if (!streamed) set({ online: false, players: [] })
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
