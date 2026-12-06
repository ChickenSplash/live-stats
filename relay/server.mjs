#!/usr/bin/env node
// The site's memory. Holds one connection to the live-stats mod in the Minecraft server (mod/),
// keeps the latest state of every player, saves it to a file now and then, and streams it to
// browsers as Server-Sent Events. While the server (or the PC it runs on) is off, browsers get
// the saved state with everyone offline. It also records what changed when (history.mjs), for
// the activity feed and the graphs, and passes on how the server is coping (perf), keeping a
// minute-by-minute record of that too. And it carries the chat (chat.mjs): it keeps what's
// said in game, and passes on what players signed in on the site write. Named mobs' statistics
// (mobs) are kept and passed on the same way as players'.
//
//   LIVE_STATS_URL     the mod, e.g. http://192.168.1.37:8101
//   LIVE_STATS_SECRET  the mod's secret (its config/live-stats.secret), for writing to the chat;
//                      without it the chat is read-only
//   STATE_FILE         where to keep the state between restarts; the history and chat go beside it
//   PORT               to listen on
//
//   GET /events     the stream: snapshot, then join, leave, update, inventory, mobs, activity, perf, chat, offline
//   GET /history    ?type=&key=&from=&to= → hourly gains per player (key left out: the whole type)
//   GET /activity   ?before=&limit=&player= → older feed rows
//   GET /perf       ?from=&to=&step= → how the server coped, in buckets of step minutes
//   GET /uptime     ?from=&to=&step= → seconds running and paused, in buckets of step minutes
//   GET /chat       ?before=&limit= → older chat lines
//   GET /chat/me    → { player } signed in with this browser's cookie, or null; { open } whether it can write now
//   POST /chat/link    { code } from /web's link → signs this browser in, as the player it was given to
//   POST /chat/send    { text } → said in game as the signed-in player
//   POST /chat/signout → forgets this browser's sign-in
//   GET /healthz

import { readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { chatLine, openChat, SESSION_MS } from './chat.mjs'
import { inFeed, openHistory, pausedNow } from './history.mjs'

const UPSTREAM = process.env.LIVE_STATS_URL ?? 'http://localhost:8101'
const STATE_FILE = process.env.STATE_FILE ?? 'state.json'
const PORT = Number(process.env.PORT ?? 8080)
const SECRET = process.env.LIVE_STATS_SECRET?.trim() ?? ''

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
/** The game's own limit for a chat message. */
const CHAT_LENGTH = 256
/** Messages a player may send from the site in a burst, and how fast that refills. */
const CHAT_BURST = 5
const CHAT_REFILL_MS = 1500

/** uuid → { uuid, name, online, seen, stats, inventory } */
let players = new Map()
/** id → a named mob, as the mod sends it (mod/…/Mobs.java): its first UUID is its id. */
let mobs = new Map()
/** Whether the Minecraft server is up, which is to say whether the mod's stream is open. */
let online = false
/** When the mod was last heard from, in milliseconds since 1970. */
let updated = 0
let dirty = false
/** The latest perf samples, oldest first: only while the server is up. */
let perf = []
const listeners = new Set()
const history = openHistory(join(dirname(STATE_FILE), 'history.db'))
const chat = openChat(join(dirname(STATE_FILE), 'chat.db'))

const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const snapshot = () =>
  event('snapshot', { online, updated, players: [...players.values()], mobs: [...mobs.values()], activity: history.recent(), perf, chat: chat.recent() })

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
    const sample = { ...data, at, paused: pausedNow(data) }
    history.perf(sample)
    perf = [...perf, sample].slice(-PERF_RECENT)
    broadcast(event('perf', sample))
    return
  }
  if (name === 'chat') {
    const line = chatLine(data)
    if (line) broadcast(event('chat', chat.add(line, at)))
    return
  }
  if (name === 'signout') {
    if (typeof data.uuid === 'string') chat.signOutEverywhere(data.uuid)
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
    // Older mods send none: keep what was known rather than forget every mob.
    if (data.mobs) mobs = new Map(data.mobs.map((mob) => [mob.id, mob]))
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
  } else if (name === 'mobs') {
    for (const [id, changes] of Object.entries(data.mobs)) mobs.set(id, mergeMob(mobs.get(id), changes))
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

/** A mob with changes folded in: fields replaced (null removes one), statistics merged. */
function mergeMob(mob, changes) {
  const next = { ...mob }
  for (const [key, value] of Object.entries(changes)) {
    if (key === 'stats') continue
    if (value === null) delete next[key]
    else next[key] = value
  }
  const stats = { ...mob?.stats }
  for (const [type, counts] of Object.entries(changes.stats ?? {})) stats[type] = { ...stats[type], ...counts }
  next.stats = stats
  return next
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
  for (const mob of mobs.values()) {
    if (mob.loaded) Object.assign(mob, { loaded: false, seen: updated })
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
    await writeFile(`${STATE_FILE}.tmp`, JSON.stringify({ updated, players: [...players.values()], mobs: [...mobs.values()] }))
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
  mobs = new Map((saved.mobs ?? []).map((mob) => [mob.id, { ...mob, loaded: false }]))
  console.log(`Loaded ${players.size} players and ${mobs.size} named mobs from ${STATE_FILE}`)
} catch {
  console.log(`No saved state at ${STATE_FILE}, starting empty`)
}

const json = (response, status, body) =>
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body))
const id = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The chat's own requests. Answers in JSON, an error as { error } in words for the page to show. */
async function chatRequest(request, response, url) {
  const path = url.pathname
  const token = /(?:^|;\s*)chat=([A-Za-z0-9_-]+)/.exec(request.headers.cookie ?? '')?.[1]
  const cookie = (value, ms) =>
    response.setHeader('Set-Cookie', `chat=${value}; Path=/api/chat; Max-Age=${Math.floor(ms / 1000)}; HttpOnly; Secure; SameSite=Strict`)
  const fail = (status, error) => json(response, status, { error })

  if (request.method === 'GET') {
    if (path === '/chat') {
      const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER)
      const limit = Math.min(Number(url.searchParams.get('limit') ?? 100), 200)
      if (!(before > 0 && limit > 0)) return fail(400, 'optionally before (a line id) and limit')
      return json(response, 200, { messages: chat.older(before, limit) })
    }
    if (path === '/chat/me') {
      const session = chat.session(token)
      return json(response, 200, { player: session ? { uuid: session.uuid, name: session.name } : null, open: online && SECRET !== '' })
    }
    return response.writeHead(404).end()
  }
  if (request.method !== 'POST') return response.writeHead(405).end()
  // Only this site's own pages can send JSON with the cookie (SameSite=Strict, and no CORS here).
  const site = request.headers['sec-fetch-site']
  if (!request.headers['content-type']?.startsWith('application/json') || (site && site !== 'same-origin')) {
    return fail(403, 'Only from the site itself')
  }
  let body
  try {
    body = JSON.parse(await readBody(request, 4096))
  } catch {
    return fail(400, 'A JSON object, please')
  }

  if (path === '/chat/link') {
    if (typeof body?.code !== 'string' || body.code.length > 100) return fail(400, 'That link is incomplete. Type /web in game for a new one.')
    const reply = await toMod('/link', { code: body.code })
    if (!reply.ok) return fail(reply.status, reply.error)
    const { uuid, name } = reply.body
    cookie(chat.signIn(uuid, name), SESSION_MS)
    return json(response, 200, { player: { uuid, name } })
  }
  if (path === '/chat/signout') {
    if (token) chat.signOut(token)
    cookie('', 0)
    return json(response, 200, { player: null })
  }
  if (path === '/chat/send') {
    const session = chat.session(token)
    if (!session) return fail(401, 'Sign in first: type /web in game.')
    const text = typeof body?.text === 'string' ? body.text.replace(/\u00a7.?|\p{Cc}/gu, '').trim() : ''
    if (!text) return fail(400, 'Nothing to send.')
    if (text.length > CHAT_LENGTH) return fail(400, `At most ${CHAT_LENGTH} characters.`)
    if (!spend(session.uuid)) return fail(429, 'Slow down a little.')
    const reply = await toMod('/say', { uuid: session.uuid, text })
    if (reply.status === 403) {
      chat.signOutEverywhere(session.uuid)
      cookie('', 0)
    }
    if (!reply.ok) return fail(reply.status, reply.error)
    return json(response, 200, {})
  }
  return response.writeHead(404).end()
}

function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk) => {
      body += chunk
      if (body.length > limit) {
        reject(new Error('too long'))
        request.destroy()
      }
    })
    request.on('end', () => resolve(body))
    request.on('error', reject)
  })
}

/** Asks the mod to do something: { ok, status, body, error }. While the server's away, 503. */
async function toMod(path, body) {
  const away = { ok: false, status: 503, error: 'The server is offline, so the chat is read-only for now.' }
  if (!online || !SECRET) return away
  try {
    const response = await fetch(`${UPSTREAM}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CONNECT_MS),
    })
    const answer = await response.json().catch(() => ({}))
    if (response.status === 401) console.error('The mod refused the chat secret: check LIVE_STATS_SECRET')
    if (response.ok) return { ok: true, status: 200, body: answer }
    return { ok: false, status: [400, 403, 404].includes(response.status) ? response.status : 503, error: answer.error ?? away.error }
  } catch {
    return away
  }
}

/** Each player's allowance of messages from the site: uuid → { tokens, at }. */
const allowance = new Map()
function spend(uuid) {
  const now = Date.now()
  const had = allowance.get(uuid) ?? { tokens: CHAT_BURST, at: now }
  const tokens = Math.min(CHAT_BURST, had.tokens + (now - had.at) / CHAT_REFILL_MS)
  if (tokens < 1) return false
  allowance.set(uuid, { tokens: tokens - 1, at: now })
  return true
}

createServer((request, response) => {
  const url = new URL(request.url, 'http://relay')
  const query = url.searchParams
  if (url.pathname === '/chat' || url.pathname.startsWith('/chat/')) {
    return chatRequest(request, response, url).catch((error) => {
      console.error(`Chat request failed: ${error.message}`)
      if (!response.headersSent) json(response, 500, { error: 'Something went wrong. Try again.' })
    })
  }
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

  if (url.pathname === '/uptime') {
    const to = Number(query.get('to') ?? Date.now())
    const from = Number(query.get('from') ?? to - DAY_MS)
    const step = Number(query.get('step') ?? 60)
    const sound = from >= 0 && to >= from && PERF_STEPS.has(step) && (to - from) / 60_000 / step <= 20_000
    if (!sound) return json(response, 400, { error: `from and to (milliseconds), step (minutes: ${[...PERF_STEPS].join(', ')}), at most 20000 buckets` })
    return json(response, 200, history.uptime({ from, to, step }))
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
}).listen(PORT, () => console.log(`Listening on ${PORT}, following ${UPSTREAM}${SECRET ? '' : ' (no LIVE_STATS_SECRET: chat is read-only)'}`))

setInterval(() => broadcast(': keep-alive\n\n'), KEEP_ALIVE_MS)
setInterval(save, SAVE_MS)
setInterval(flush, FLUSH_MS)
history.prune()
chat.prune()
setInterval(() => {
  history.prune()
  chat.prune()
}, DAY_MS)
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
