#!/usr/bin/env node
// The site's memory. Holds one connection to the live-stats mod in the Minecraft server (mod/),
// keeps the latest state of every player, saves it to a file now and then, and streams it to
// browsers as Server-Sent Events. While the server (or the PC it runs on) is off, browsers get
// the saved state with everyone offline. It also records what changed when (history.mjs), for
// the activity feed and the graphs, and passes on how the server is coping (perf), keeping a
// minute-by-minute record of that too.
//
//   LIVE_STATS_URL  the mod, e.g. http://192.168.1.37:8101
//   STATE_FILE      where to keep the state between restarts; the history goes beside it
//   PORT            to listen on
//
//   GET /events     the stream: snapshot, then join, leave, update, inventory, activity, perf, offline
//   GET /history    ?type=&key=&from=&to= → hourly gains per player (key left out: the whole type)
//   GET /activity   ?before=&limit=&player= → older feed rows
//   GET /perf       ?from=&to=&step= → how the server coped, in buckets of step minutes
//   GET /healthz

import { readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { inFeed, openHistory } from './history.mjs'

const UPSTREAM = process.env.LIVE_STATS_URL ?? 'http://localhost:8101'
const STATE_FILE = process.env.STATE_FILE ?? 'state.json'
const PORT = Number(process.env.PORT ?? 8080)

const MAX_LISTENERS = 200
/** A browser this many bytes behind is cut off rather than buffered for. */
const MAX_BEHIND = 4 << 20
const KEEP_ALIVE_MS = 15_000
const SAVE_MS = 30_000
const CONNECT_MS = 5_000
/** The mod sends a keep-alive every 15 seconds, so this long without a byte means it has gone. */
const STALL_MS = 45_000
const RETRY_MS = 5_000
const FLUSH_MS = 10_000
/** Back after longer than this, what was gained meanwhile is marked as a catch-up. */
const GAP_MS = 120_000
const DAY_MS = 86_400_000
/** How many of the latest perf samples (one a second) every browser gets up front. */
const PERF_RECENT = 120
/** Perf buckets the page may ask for, in minutes. */
const PERF_STEPS = new Set([1, 5, 15, 60, 360, 1440])

/** uuid → { uuid, name, online, seen, stats, inventory } */
let players = new Map()
/** Whether the Minecraft server is up, which is to say whether the mod's stream is open. */
let online = false
/** When the mod was last heard from, in milliseconds since 1970. */
let updated = 0
let dirty = false
/** The latest perf samples, oldest first: only while the server is up. */
let perf = []
const listeners = new Set()
const history = openHistory(join(dirname(STATE_FILE), 'history.db'))

const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const snapshot = () => event('snapshot', { online, updated, players: [...players.values()], activity: history.recent(), perf })

function broadcast(text) {
  for (const response of listeners) {
    if (response.writableLength > MAX_BEHIND) response.destroy()
    else response.write(text)
  }
}

/**
 * Records how far a player's numbers have moved past what was known of them, and returns the
 * feed rows that makes. Only live updates reach the feed: after a gap nobody saw the order.
 */
function record(known, stats, at, live) {
  const rows = new Map()
  let gained = false
  for (const [type, counts] of Object.entries(stats)) {
    for (const [key, n] of Object.entries(counts)) {
      const more = n - (known.stats?.[type]?.[key] ?? 0)
      if (more <= 0) continue
      gained = true
      history.gain(known.uuid, type, key, more, at)
      if (live && inFeed(type, key)) {
        const row = history.note(known, type, key, more, at)
        rows.set(row.id, row)
      }
    }
  }
  return { rows: [...rows.values()], gained }
}

/** One event from the mod: fold it into the state and pass it on. */
function apply(name, data) {
  const at = Date.now()
  const gap = at - updated
  updated = at
  if (name === 'perf') {
    // Timed by the relay's clock, like everything else it records.
    const sample = { ...data, at }
    history.perf(sample)
    perf = [...perf, sample].slice(-PERF_RECENT)
    broadcast(event('perf', sample))
    return
  }
  dirty = true
  if (name === 'snapshot') {
    // The mod knows every player, so its snapshot replaces whatever was here. With nothing
    // known before, it's the starting point rather than a gain.
    let gained = false
    for (const player of data.players) {
      history.named(player.uuid, player.name)
      if (players.size > 0) gained = record(players.get(player.uuid) ?? player, player.stats, at, false).gained || gained
    }
    if (gained && gap > GAP_MS) history.caughtUp(at)
    players = new Map(data.players.map((player) => [player.uuid, player]))
    online = true
    broadcast(snapshot())
    return
  }
  let rows = []
  if (name === 'join') {
    history.named(data.uuid, data.name)
    record(players.get(data.uuid) ?? data, data.stats, at, false)
    players.set(data.uuid, data)
    rows = [history.note(data, 'join', '', 1, at)]
  } else if (name === 'leave') {
    const player = players.get(data.uuid)
    if (!player) return
    Object.assign(player, { online: false, seen: data.seen })
    rows = [history.note(player, 'leave', '', 1, at)]
  } else if (name === 'inventory') {
    // Only what changed: the whole inventory comes with join and the snapshot.
    const player = players.get(data.uuid)
    if (!player) return
    player.inventory = mergeInventory(player.inventory, data.inventory)
  } else if (name === 'update') {
    for (const [uuid, changes] of Object.entries(data.players)) {
      const player = players.get(uuid)
      if (!player) continue
      rows.push(...record(player, changes, at, true).rows)
      for (const [type, counts] of Object.entries(changes)) Object.assign((player.stats[type] ??= {}), counts)
    }
  } else {
    return
  }
  broadcast(event(name, data) + rows.map((row) => event('activity', row)).join(''))
}

/** An inventory with changes folded in: slots set to null were emptied. */
function mergeInventory(inventory, changes) {
  const slots = { ...inventory?.slots }
  for (const [slot, item] of Object.entries(changes.slots ?? {})) {
    if (item === null) delete slots[slot]
    else slots[slot] = item
  }
  return { ...inventory, ...changes, slots }
}

function wentOffline(reason) {
  if (!online) return
  console.log(`Lost the Minecraft server (${reason}), serving the saved state`)
  online = false
  perf = []
  for (const player of players.values()) {
    if (player.online) Object.assign(player, { online: false, seen: updated })
  }
  broadcast(event('offline', { updated }))
  save()
}

/** Follows the mod's stream until it ends or stalls. Says whether it ever got going, and why it stopped. */
async function follow() {
  const abort = new AbortController()
  let connected = false
  let timer
  const expectWithin = (ms) => {
    clearTimeout(timer)
    timer = setTimeout(() => abort.abort(new Error('timed out')), ms)
  }
  try {
    expectWithin(CONNECT_MS)
    const response = await fetch(`${UPSTREAM}/events`, { signal: abort.signal })
    if (!response.ok) throw new Error(`status ${response.status}`)
    connected = true
    console.log('Following the Minecraft server')
    const decoder = new TextDecoder()
    let buffer = ''
    for await (const chunk of response.body) {
      expectWithin(STALL_MS)
      buffer += decoder.decode(chunk, { stream: true })
      for (let end; (end = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(end + 2)) {
        const lines = buffer.slice(0, end).split('\n')
        const name = lines.find((line) => line.startsWith('event: '))?.slice(7)
        const data = lines.find((line) => line.startsWith('data: '))?.slice(6)
        if (name && data) apply(name, JSON.parse(data))
      }
    }
    return { connected, reason: 'stream ended' }
  } catch (error) {
    return { connected, reason: error.cause?.code ?? error.message }
  } finally {
    clearTimeout(timer)
  }
}

/** Writes history out, logging rather than failing: the next flush tries again. */
function flush() {
  try {
    history.flush()
  } catch (error) {
    console.error(`Could not write history: ${error.message}`)
  }
}

async function save() {
  flush()
  if (!dirty) return
  dirty = false
  try {
    // Written beside and renamed over, so a crash can't leave half a file.
    await writeFile(`${STATE_FILE}.tmp`, JSON.stringify({ updated, players: [...players.values()] }))
    await rename(`${STATE_FILE}.tmp`, STATE_FILE)
  } catch (error) {
    dirty = true
    console.error(`Could not save the state: ${error.message}`)
  }
}

try {
  const saved = JSON.parse(await readFile(STATE_FILE, 'utf8'))
  updated = saved.updated
  players = new Map(saved.players.map((player) => [player.uuid, { ...player, online: false }]))
  console.log(`Loaded ${players.size} players from ${STATE_FILE}`)
} catch {
  console.log(`No saved state at ${STATE_FILE}, starting empty`)
}

const json = (response, status, body) =>
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body))
const id = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

createServer((request, response) => {
  const url = new URL(request.url, 'http://relay')
  const query = url.searchParams
  if (request.method !== 'GET') return response.writeHead(405).end()
  if (url.pathname === '/healthz') return response.writeHead(200).end('ok\n')

  if (url.pathname === '/history') {
    const [type, key] = [query.get('type') ?? '', query.get('key')]
    const to = Number(query.get('to') ?? Date.now())
    const from = Number(query.get('from') ?? to - 30 * DAY_MS)
    const sound = id.test(type) && (key === null || id.test(key)) && from >= 0 && to >= from
    if (!sound) return json(response, 400, { error: 'type, and optionally key, from and to (milliseconds)' })
    return json(response, 200, history.gains({ type, key: key ?? undefined, from, to }))
  }

  if (url.pathname === '/activity') {
    const before = Number(query.get('before') ?? Number.MAX_SAFE_INTEGER)
    const limit = Math.min(Number(query.get('limit') ?? 50), 200)
    const player = query.get('player')
    const sound = before > 0 && limit > 0 && (player === null || uuid.test(player))
    if (!sound) return json(response, 400, { error: 'optionally before (a row id), limit and player (a uuid)' })
    return json(response, 200, { rows: history.activity({ before, limit, uuid: player ?? undefined }) })
  }

  if (url.pathname === '/perf') {
    const to = Number(query.get('to') ?? Date.now())
    const from = Number(query.get('from') ?? to - DAY_MS)
    const step = Number(query.get('step') ?? 15)
    const sound = from >= 0 && to >= from && PERF_STEPS.has(step) && (to - from) / 60_000 / step <= 2000
    if (!sound) return json(response, 400, { error: `from and to (milliseconds), step (minutes: ${[...PERF_STEPS].join(', ')}), at most 2000 buckets` })
    return json(response, 200, history.perfRange({ from, to, step }))
  }

  if (url.pathname !== '/events') return response.writeHead(404).end()
  if (listeners.size >= MAX_LISTENERS) return response.writeHead(503).end()
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    // Tells nginx to pass each event on as it arrives.
    'X-Accel-Buffering': 'no',
  })
  response.write(snapshot())
  listeners.add(response)
  response.on('close', () => listeners.delete(response))
}).listen(PORT, () => console.log(`Listening on ${PORT}, following ${UPSTREAM}`))

setInterval(() => broadcast(': keep-alive\n\n'), KEEP_ALIVE_MS)
setInterval(save, SAVE_MS)
setInterval(flush, FLUSH_MS)
history.prune()
setInterval(() => history.prune(), DAY_MS)
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => save().finally(() => process.exit(0)))

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A stream that was working gets one quick retry before the server counts as down.
for (let retried = false; ; ) {
  const { connected, reason } = await follow()
  if (connected) retried = false
  if (online && !retried) {
    retried = true
    await sleep(1000)
    continue
  }
  wentOffline(reason)
  await sleep(RETRY_MS)
}
