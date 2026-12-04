// A one-time fill of uptime_minute, the on, paused and off bands of the graphs, for the time
// before the relay recorded it itself:
//   - perf_minute's empty minutes from before live-stats 2.3.1, which counted waiting for
//     players as ticking at nothing, are marked paused, as the relay now marks them as they come
//     (and the minutes the pause began in, whose lowest tick rate is the five-second window
//     running down to nothing, get their average as their lowest instead)
//   - every minute in perf_minute goes into uptime_minute
//   - for every other minute (before perf_minute begins, and while the relay couldn't see the
//     server) the server's logs say when it was up and when paused (scripts/uptime.mjs)
// Minutes uptime_minute already has are left alone, so it can run beside the relay.
//
//   node scripts/uptime.mjs <logs> | docker compose run --rm -T relay node /app/backfill-uptime.mjs [--write]
// Without --write it only reports what it would do.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openHistory } from './history.mjs'

const MINUTE = 60_000
const write = process.argv[2] === '--write'
const STATE_FILE = process.env.STATE_FILE ?? '/state/state.json'
const file = join(dirname(STATE_FILE), 'history.db')
// Creates uptime_minute if the relay hasn't yet.
openHistory(file).close()
const db = new DatabaseSync(file)
db.exec('PRAGMA busy_timeout = 10000')

const spans = JSON.parse(readFileSync(0, 'utf8'))
// The minute in progress is the relay's to write.
const cut = Math.floor(Date.now() / MINUTE) * MINUTE

// minute → [seconds running, seconds paused], from the logs.
const fromLogs = new Map()
for (const [from, to, state] of spans) {
  for (let at = from; at < Math.min(to, cut); ) {
    const minute = Math.floor(at / MINUTE)
    const until = Math.min(to, cut, (minute + 1) * MINUTE)
    const seconds = fromLogs.get(minute) ?? [0, 0]
    seconds[state === 'paused' ? 1 : 0] += (until - at) / 1000
    fromLogs.set(minute, seconds)
    at = until
  }
}

db.exec('BEGIN')
const fixed = db
  .prepare(
    `UPDATE perf_minute SET ticking = 0, tps_sum = 0, tps_min = NULL, mspt_sum = 0, mspt_max = NULL
     WHERE players_max = 0 AND ticking > 0 AND tps_sum / ticking < 1`,
  )
  .run().changes
db.prepare('UPDATE perf_minute SET tps_min = tps_sum / ticking WHERE players_max = 0 AND ticking > 0 AND tps_min < 1').run()
const copied = db.prepare('INSERT OR IGNORE INTO uptime_minute SELECT minute, ticking, samples - ticking FROM perf_minute').run().changes
const add = db.prepare('INSERT OR IGNORE INTO uptime_minute (minute, running, paused) VALUES (?, ?, ?)')
let logged = 0
for (const [minute, [running, paused]] of fromLogs) logged += add.run(minute, Math.round(running), Math.round(paused)).changes
db.exec(write ? 'COMMIT' : 'ROLLBACK')

console.log(`${write ? 'Did' : 'Would'}: mark ${fixed} empty minutes of perf_minute paused, copy ${copied} minutes from it,`)
console.log(`and add ${logged} from the logs, which begin ${new Date(spans[0]?.[0]).toISOString()}.`)
if (!write) console.log('Nothing written: run again with --write.')
