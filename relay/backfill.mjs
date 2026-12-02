// A one-time fill of the history from before the relay began recording. The game only keeps
// totals, so what each player had already done by then (their total now, less everything
// recorded since) is spread over the hours they were on the server, in proportion to how long
// they were on in each. The graphs then add up to the totals; when within a session something
// happened is a guess.
//
// Run with the relay stopped, so its totals and its history agree:
//   node scripts/sessions.mjs <logs> | docker compose run --rm -T relay node /app/backfill.mjs [--write | --undo]
// Without --write it only reports what it would do.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const HOUR = 3_600_000
const mode = process.argv[2]
const STATE_FILE = process.env.STATE_FILE ?? '/state/state.json'
const db = new DatabaseSync(join(dirname(STATE_FILE), 'history.db'))
db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value) WITHOUT ROWID')
const done = db.prepare("SELECT value FROM meta WHERE key = 'estimated_before'").get()?.value

if (mode === '--undo') {
  if (done == null) throw new Error('Nothing to undo.')
  const { changes } = db.prepare('DELETE FROM gains_hour WHERE hour < ?').run(done / HOUR)
  db.exec("DELETE FROM meta WHERE key = 'estimated_before'")
  console.log(`Removed ${changes} rows from before ${new Date(done).toISOString()}.`)
  process.exit(0)
}
if (done != null) throw new Error(`Already filled up to ${new Date(done).toISOString()}; --undo first.`)

const sessions = JSON.parse(readFileSync(0, 'utf8'))
const { players } = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
// Everything from this hour on is the relay's own record.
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
  // hour → milliseconds on the server in it, before the relay's own record begins.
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
if (mode === '--write') {
  db.prepare("INSERT INTO meta (key, value) VALUES ('estimated_before', ?)").run(cut)
  db.exec('COMMIT')
  console.log(`Wrote ${rows} rows, all before ${new Date(cut).toISOString()}.`)
} else {
  db.exec('ROLLBACK')
  console.log(`Would write ${rows} rows, all before ${new Date(cut).toISOString()}. Nothing written: add --write.`)
}
