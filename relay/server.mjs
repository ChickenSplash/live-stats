#!/usr/bin/env node
// The site's memory. Holds one connection to the live-stats mod in the Minecraft server (mod/),
// keeps the latest state of every player, saves it to a file now and then, and streams it to
// browsers as Server-Sent Events. While the server (or the PC it runs on) is off, browsers get
// the saved state with everyone offline.
//
//   LIVE_STATS_URL  the mod, e.g. http://192.168.1.37:8101
//   STATE_FILE      where to keep the state between restarts
//   PORT            to listen on (GET /events, GET /healthz)

import { readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'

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

/** uuid → { uuid, name, online, seen, stats } */
let players = new Map()
/** Whether the Minecraft server is up, which is to say whether the mod's stream is open. */
let online = false
/** When the mod was last heard from, in milliseconds since 1970. */
let updated = 0
let dirty = false
const listeners = new Set()

const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const snapshot = () => event('snapshot', { online, updated, players: [...players.values()] })

function broadcast(text) {
  for (const response of listeners) {
    if (response.writableLength > MAX_BEHIND) response.destroy()
    else response.write(text)
  }
}

/** One event from the mod: fold it into the state and pass it on. */
function apply(name, data) {
  updated = Date.now()
  dirty = true
  if (name === 'snapshot') {
    // The mod knows every player, so its snapshot replaces whatever was here.
    players = new Map(data.players.map((player) => [player.uuid, player]))
    online = true
    broadcast(snapshot())
    return
  }
  if (name === 'join') {
    players.set(data.uuid, data)
  } else if (name === 'leave') {
    const player = players.get(data.uuid)
    if (player) Object.assign(player, { online: false, seen: data.seen })
  } else if (name === 'update') {
    for (const [uuid, changes] of Object.entries(data.players)) {
      const player = players.get(uuid)
      if (!player) continue
      for (const [type, counts] of Object.entries(changes)) Object.assign((player.stats[type] ??= {}), counts)
    }
  } else {
    return
  }
  broadcast(event(name, data))
}

function wentOffline(reason) {
  if (!online) return
  console.log(`Lost the Minecraft server (${reason}), serving the saved state`)
  online = false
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

async function save() {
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

createServer((request, response) => {
  if (request.method !== 'GET') return response.writeHead(405).end()
  if (request.url === '/healthz') return response.writeHead(200).end('ok\n')
  if (request.url !== '/events') return response.writeHead(404).end()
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
