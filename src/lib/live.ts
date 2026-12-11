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
  /** What they carry: live while they're on, as they left it otherwise. Missing for nobody seen since the mod could tell. */
  inventory?: Inventory
}

/**
 * A named mob, as the live-stats mod follows it (mod/…/Mobs.java). id is the first UUID it was
 * seen with: converting (villager to witch) or a trip in a bucket gives it a new uuid, not a new id.
 * stats are laid out like a player's, with the game's own ids, plus live-stats:time_active (ticks).
 */
export type NamedMob = {
  id: string
  uuid: string
  name: string
  /** False once its name was taken away: kept, but not shown. */
  named: boolean
  names: { name: string; at: number }[]
  /** Entity id, e.g. "minecraft:villager"; types is every kind it has been. */
  type: string
  types: { type: string; at: number }[]
  /** When it was first seen and last unloaded, in milliseconds since 1970. */
  first: number
  seen: number
  /** In a loaded chunk right now. */
  loaded: boolean
  /** Scooped up and in a bucket. */
  bucket: boolean
  /** Left the world without dying (despawned, removed in peaceful). */
  gone: boolean
  death?: { at: number; message: string; by?: { type: string; name?: string } }
  owner?: { uuid: string; name?: string }
  dim?: string
  pos?: [number, number, number]
  health: number
  maxHealth: number
  baby: boolean
  /** Villagers: "minecraft:librarian" and level 1 to 5. */
  profession?: string
  tier?: number
  stats: Record<string, Counts>
}

/** A run of tooltip text in one style: the game's own colours. */
export type TooltipRun = { text: string; colour?: string; italic?: boolean }

export type Item = {
  id: string
  count: number
  /** Uses lost and the most it has, for things that wear out. */
  damage?: number
  maxDamage?: number
  /** Enchanted, or otherwise shimmering. */
  glint?: boolean
  /** As the game shows it, a line at a time, the name first. */
  tooltip: TooltipRun[][]
}

/**
 * Slots "0" to "35" (the hotbar is 0 to 8), "head", "chest", "legs", "feet" and "offhand"; empty
 * ones are left out. progress is how far through the level, 0 to 1.
 */
export type Inventory = {
  selected: number
  health: number
  maxHealth: number
  food: number
  level: number
  progress: number
  slots: Record<string, Item>
}

/**
 * A row of the activity feed, as the site records it. type is a statistic's type
 * ("minecraft:mined") with stat its entry, or "join" or "leave". A row keeps growing while the
 * player keeps at it: at is when it last did.
 */
export type Activity = { id: number; uuid: string; name: string; type: string; stat: string; amount: number; at: number }

/**
 * How the server is coping, sampled by the mod once a second. cpu is the Minecraft process's
 * share of the whole machine (0 to 1, across `cores`); memory figures are bytes. paused means
 * the game isn't ticking on purpose (waiting for players, or frozen), so the tick figures mean
 * nothing just then.
 */
export type PerfSample = {
  at: number
  tps: number
  target: number
  mspt: number
  msptMax: number
  paused: boolean
  cpu: number
  cores: number
  heapUsed: number
  heapCommitted: number
  heapMax: number
  rss: number
  memTotal: number
  gcMs: number
  players: number
  chunks: number
  entities: number
}

/**
 * A line of the chat, as the site keeps it. chat is said in game and web on this site, both
 * plain text; game is the server's own (deaths, joins, advancements, /say), styled as the game
 * styles it.
 */
export type ChatLine = { id: number; at: number } & (
  { kind: 'chat' | 'web'; uuid: string; name: string; text: string } | { kind: 'game'; runs: TooltipRun[] }
)

/** Everything the site knows, all of it from the one stream. */
export type Live = {
  /** Whether the Minecraft server is up. */
  online: boolean
  /** When the server was last heard from, in milliseconds since 1970. */
  updated: number
  /** Everyone who has ever played. */
  players: Player[]
  /** Every named mob there has been, dead ones included. */
  mobs: NamedMob[]
  /** The latest of the feed, newest first. */
  activity: Activity[]
  /** The chat since the page opened, and a little before: oldest first. */
  chat: ChatLine[]
}

/** live is undefined until the first snapshot; failed means the stream couldn't be opened at all. */
type Feed = { live?: Live; failed: boolean }

/** How often to try again while the stream can't be opened. */
const RETRY_MS = 10_000
/** How much of the feed to hold on to; older rows are a query away. */
const KEPT = 200
/** Chat lines to hold: plenty for a page left open, and it never drops any a reader paged back past. */
const CHAT_KEPT = 2000

let feed: Feed = { failed: false }
/**
 * The latest perf samples, oldest first; empty while the server is down. Kept apart from the
 * feed so a sample a second doesn't redraw every page, only the ones that show it.
 */
let perf: PerfSample[] = []
const perfListeners = new Set<() => void>()
/** How many seconds of samples to hold: the site sends the last two minutes up front. */
const PERF_KEPT = 120
let source: EventSource | undefined
let retry: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function set(next: Feed) {
  feed = next
  listeners.forEach((notify) => notify())
}

function setPerf(next: PerfSample[]) {
  perf = next
  perfListeners.forEach((notify) => notify())
}

/** An inventory with changes folded in: a slot set to null was emptied. */
function mergeInventory(inventory: Inventory | undefined, changes: Omit<Inventory, 'slots'> & { slots: Record<string, Item | null> }) {
  const slots = { ...inventory?.slots }
  for (const [slot, item] of Object.entries(changes.slots)) {
    if (item === null) delete slots[slot]
    else slots[slot] = item
  }
  return { ...inventory, ...changes, slots }
}

/** A mob with changes folded in: fields replaced (null removes one), statistics merged. */
function mergeMob(mob: NamedMob | undefined, changes: Partial<Record<keyof NamedMob, unknown>>) {
  const next: Record<string, unknown> = { ...mob }
  for (const [key, value] of Object.entries(changes)) {
    if (key === 'stats') continue
    if (value === null) delete next[key]
    else next[key] = value
  }
  next.stats = merge(mob?.stats ?? {}, (changes.stats as Player['stats'] | undefined) ?? {})
  return next as NamedMob
}

function merge(stats: Player['stats'], changes: Player['stats']) {
  const next = { ...stats }
  for (const [type, counts] of Object.entries(changes)) next[type] = { ...next[type], ...counts }
  return next
}

/**
 * The site's stream (mod/common/src/.../site/Site.java): a snapshot of every player, then joins, leaves and
 * each second's changed numbers and inventory slots as the live-stats mod (mod/) in the Minecraft server sees them,
 * the feed rows those make, the chat, and "offline" when the server goes away.
 */
function connect() {
  let streamed = false
  const stream = new EventSource('/live/events')
  source = stream

  function on<T>(name: string, apply: (data: T, live: Live) => Partial<Live>) {
    stream.addEventListener(name, (event) => {
      const data = JSON.parse(event.data) as T
      // Only a snapshot can start things off.
      const live = feed.live ?? (name === 'snapshot' ? { online: false, updated: 0, players: [], mobs: [], activity: [], chat: [] } : undefined)
      if (!live) return
      streamed = true
      set({ failed: false, live: { ...live, ...apply(data, live) } })
    })
  }
  const change = (players: Player[], uuid: string, to: Partial<Player>) =>
    players.map((player) => (player.uuid === uuid ? { ...player, ...to } : player))

  // A snapshot after a reconnect keeps the chat already here: the lines in between would be missing otherwise.
  on<Pick<Live, 'online' | 'updated' | 'players' | 'activity'> & { perf?: PerfSample[]; chat?: ChatLine[]; mobs?: NamedMob[] }>(
    'snapshot',
    ({ perf, chat = [], mobs = [], ...data }, live) => {
      setPerf(perf ?? [])
      const newest = live.chat.at(-1)?.id ?? 0
      return { ...data, mobs, chat: [...live.chat, ...chat.filter((line) => line.id > newest)].slice(-CHAT_KEPT) }
    },
  )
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
  on<{ uuid: string; inventory: Parameters<typeof mergeInventory>[1] }>('inventory', ({ uuid, inventory }, live) => ({
    players: live.players.map((player) =>
      player.uuid === uuid ? { ...player, inventory: mergeInventory(player.inventory, inventory) } : player,
    ),
  }))
  // Each second's changes to named mobs, a whole one when it's new.
  on<{ mobs: Record<string, Partial<Record<keyof NamedMob, unknown>>> }>('mobs', (data, live) => {
    const byId = new Map(live.mobs.map((mob) => [mob.id, mob]))
    for (const [id, changes] of Object.entries(data.mobs)) byId.set(id, mergeMob(byId.get(id), changes))
    return { mobs: [...byId.values()] }
  })
  // A new row, or one that has just grown, goes on top.
  on<Activity>('activity', (row, live) => ({
    activity: [row, ...live.activity.filter((a) => a.id !== row.id)].slice(0, KEPT),
  }))
  on<ChatLine>('chat', (line, live) => ({ chat: [...live.chat, line].slice(-CHAT_KEPT) }))
  stream.addEventListener('perf', (event) => setPerf([...perf, JSON.parse(event.data) as PerfSample].slice(-PERF_KEPT)))
  on<{ updated: number }>('offline', ({ updated }, live) => {
    setPerf([])
    return {
      online: false,
      updated,
      players: live.players.map((player) => (player.online ? { ...player, online: false, seen: updated } : player)),
      mobs: live.mobs.map((mob) => (mob.loaded ? { ...mob, loaded: false, seen: updated } : mob)),
    }
  })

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

/**
 * The last couple of minutes of perf samples, oldest first, growing by one a second. Empty while
 * the server is down. Needs the stream open, which App's useStats keeps it.
 */
export function usePerf(): PerfSample[] {
  return useSyncExternalStore(
    (notify) => {
      perfListeners.add(notify)
      return () => perfListeners.delete(notify)
    },
    () => perf,
  )
}

/** Undefined until the first snapshot arrives. */
export function useLive(): Live | undefined {
  return useFeed().live
}
