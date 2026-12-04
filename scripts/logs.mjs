// Reads a Minecraft server's logs folder in order, rotated files then latest.log, giving each
// stamped line with its time in milliseconds since 1970. For sessions.mjs and uptime.mjs.
//
// Assumes the server's clock is UTC, which the itzg image's is unless TZ is set.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAY = 86_400_000

/** Every stamped line of every log in the folder, oldest first: { at, line }. */
export function* logLines(dir) {
  // 2026-11-19-2.log.gz, in order, then latest.log.
  const rotated = readdirSync(dir)
    .map((name) => ({ name, at: name.match(/^(\d{4}-\d{2}-\d{2})-(\d+)\.log\.gz$/) }))
    .filter((file) => file.at)
    .sort((a, b) => a.at[1].localeCompare(b.at[1]) || a.at[2] - b.at[2])
    .map((file) => ({ path: join(dir, file.name), day: Date.parse(file.at[1]) }))
  const latest = join(dir, 'latest.log')
  const files = [...rotated, { path: latest, day: Math.floor(statSync(latest).mtimeMs / DAY) * DAY, endsToday: true }]

  for (const file of files) {
    const raw = readFileSync(file.path)
    const lines = (file.path.endsWith('.gz') ? gunzipSync(raw) : raw).toString().split('\n')
    // Lines stamped with only a time take their day from the file, moving on a day at midnight.
    const times = lines.map((line) => line.match(/^\[(?:(\d{2})(\w{3})(\d{4}) )?(\d{2}):(\d{2}):(\d{2})/))
    let day = file.day
    if (file.endsToday) {
      // latest.log is named for nothing, so count its midnights back from when it was last written.
      let midnights = 0
      let before = -1
      for (const t of times) {
        if (!t || t[1]) continue
        const seconds = t[4] * 3600 + t[5] * 60 + +t[6]
        if (seconds < before) midnights++
        before = seconds
      }
      day -= midnights * DAY
    }
    let before = -1
    for (const [i, line] of lines.entries()) {
      const t = times[i]
      if (!t) continue
      const inDay = (t[4] * 3600 + t[5] * 60 + +t[6]) * 1000
      let at
      if (t[1]) at = Date.UTC(+t[3], MONTHS.indexOf(t[2]), +t[1]) + inDay
      else {
        if (inDay < before) day += DAY
        before = inDay
        at = day + inDay
      }
      yield { at, line }
    }
  }
}
