#!/usr/bin/env node
// A one-time fill of a server's history from before the live-stats mod began recording, for a
// server that never had the relay (the EEG creative server). The same method as the relay's
// backfill (git history before 3.0.0): each player's totals in the world's stats files, less
// what the mod has recorded since, spread over the hours the logs show them online; and the
// on, paused and off bands from the logs for every minute before the mod's own.
//
// Run with the server stopped, so the stats files and history.db agree and nothing else writes:
//   node scripts/backfill-world.mjs <server data folder> [--write | --undo]
// Without --write it only reports what it would do.

import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const HOUR = 3_600_000
const MINUTE = 60_000
const [data, mode] = process.argv.slice(2)
if (!data) throw new Error('Which server data folder?')
const here = dirname(fileURLToPath(import.meta.url))
const world = join(data, 'world')
const logs = join(data, 'logs')
const db = new DatabaseSync(join(world, 'live-stats', 'history.db'))
db.exec('PRAGMA busy_timeout = 10000')
const done = db.prepare("SELECT value FROM meta WHERE key = 'estimated_before'").get()?.value

if (mode === '--undo') {
  if (done == null) throw new Error('Nothing to undo.')
  const { changes } = db.prepare('DELETE FROM gains_hour WHERE hour < ?').run(done / HOUR)
  const uptime = db.prepare('DELETE FROM uptime_minute WHERE minute < ?').run(done / MINUTE).changes
  db.exec("DELETE FROM meta WHERE key = 'estimated_before'")
  console.log(`Removed ${changes} gains and ${uptime} uptime minutes from before ${new Date(done).toISOString()}.`)
  process.exit(0)
}
if (done != null) throw new Error(`Already filled up to ${new Date(done).toISOString()}; --undo first.`)

const node = (script) => JSON.parse(execFileSync(process.execPath, [join(here, script), logs], { maxBuffer: 1 << 28 }).toString())
const sessions = node('sessions.mjs')
const spans = node('uptime.mjs')

// Names as the server last knew them.
const names = new Map(JSON.parse(readFileSync(join(data, 'usercache.json'), 'utf8')).map((e) => [e.uuid, e.name]))
const statsDir = join(world, 'players', 'stats')
const players = readdirSync(statsDir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => {
    const uuid = file.slice(0, -5)
    return { uuid, name: names.get(uuid) ?? uuid, stats: JSON.parse(readFileSync(join(statsDir, file), 'utf8')).stats ?? {} }
  })

// Everything from this hour on is the mod's own record.
const first = db.prepare('SELECT MIN(hour) AS hour FROM gains_hour').get().hour ?? Math.floor(Date.now() / HOUR)
const cut = first * HOUR

const recorded = new Map()
for (const row of db
  .prepare('SELECT p.uuid, s.type, s.key, SUM(g.amount) AS amount FROM gains_hour g JOIN players p ON p.id = g.player_id JOIN stats s ON s.id = g.stat_id GROUP BY g.player_id, g.stat_id')
  .all())
  recorded.set(`${row.uuid}\n${row.type}\n${row.key}`, row.amount)

const insertPlayer = db.prepare('INSERT INTO players (uuid, name) VALUES (?, ?) ON CONFLICT (uuid) DO UPDATE SET name = excluded.name RETURNING id')
const insertStat = db.prepare('INSERT INTO stats (type, key) VALUES (?, ?) ON CONFLICT (type, key) DO UPDATE SET type = type RETURNING id')
const addGain = db.prepare('INSERT INTO gains_hour (hour, player_id, stat_id, amount) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET amount = amount + excluded.amount')
const statIds = new Map()

let rows = 0
db.exec('BEGIN')
for (const player of players) {
  // hour → milliseconds on the server in it, before the mod's own record begins.
  const on = new Map()
  for (const [from, to] of sessions[player.name] ?? []) {
    for (let at = from; at < Math.min(to, cut); ) {
      const hour = Math.floor(at / HOUR)
      const until = Math.min(to, cut, (hour + 1) * HOUR)
      on.set(hour, (on.get(hour) ?? 0) + until - at)
      at = until
    }
  }
  // Nobody the logs don't know should lose their totals: theirs go in the hour before recording.
  if (on.size === 0) on.set(first - 1, 1)
  const hours = [...on].sort((a, b) => a[0] - b[0])
  const whole = hours.reduce((sum, [, ms]) => sum + ms, 0)

  const playerId = insertPlayer.get(player.uuid, player.name).id
  let stats = 0
  for (const [type, entries] of Object.entries(player.stats)) {
    for (const [key, total] of Object.entries(entries)) {
      const earlier = total - (recorded.get(`${player.uuid}\n${type}\n${key}`) ?? 0)
      if (earlier <= 0) continue
      stats++
      const name = `${type}\n${key}`
      if (!statIds.has(name)) statIds.set(name, insertStat.get(type, key).id)
      // Shared out by running total, so the whole numbers add up to exactly what there was.
      let passed = 0
      let given = 0
      for (const [hour, ms] of hours) {
        passed += ms
        const share = Math.floor((earlier * passed) / whole) - given
        if (share > 0) {
          addGain.run(hour, playerId, statIds.get(name), share)
          rows++
        }
        given += share
      }
    }
  }
  console.log(`${player.name.padEnd(16)} ${String(stats).padStart(5)} statistics over ${String(hours.length).padStart(3)} hours (${(whole / HOUR).toFixed(1)} h on the server)`)
}

// On, paused and off: every minute before the mod's own first one, from the logs.
const firstMinute = db.prepare('SELECT MIN(minute) AS minute FROM uptime_minute').get().minute ?? Math.floor(Date.now() / MINUTE)
const fromLogs = new Map()
for (const [from, to, state] of spans) {
  for (let at = from; at < Math.min(to, firstMinute * MINUTE); ) {
    const minute = Math.floor(at / MINUTE)
    const until = Math.min(to, firstMinute * MINUTE, (minute + 1) * MINUTE)
    const seconds = fromLogs.get(minute) ?? [0, 0]
    seconds[state === 'paused' ? 1 : 0] += (until - at) / 1000
    fromLogs.set(minute, seconds)
    at = until
  }
}
const addMinute = db.prepare('INSERT OR IGNORE INTO uptime_minute (minute, running, paused) VALUES (?, ?, ?)')
let minutes = 0
for (const [minute, [running, paused]] of fromLogs) minutes += addMinute.run(minute, Math.round(running), Math.round(paused)).changes

if (mode === '--write') {
  db.prepare("INSERT INTO meta (key, value) VALUES ('estimated_before', ?)").run(cut)
  db.exec('COMMIT')
  console.log(`Wrote ${rows} gains, all before ${new Date(cut).toISOString()}, and ${minutes} uptime minutes from the logs.`)
} else {
  db.exec('ROLLBACK')
  console.log(`Would write ${rows} gains, all before ${new Date(cut).toISOString()}, and ${minutes} uptime minutes from the logs (from ${new Date(spans[0]?.[0]).toISOString()}). Nothing written: add --write.`)
}
