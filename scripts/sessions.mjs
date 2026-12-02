#!/usr/bin/env node
// When everyone was on the server, read from its logs: { name: [[from, to], ...] } in
// milliseconds since 1970, on standard output. For relay/backfill.mjs, which spreads what was
// gained before the relay began recording over the time each player was actually playing.
//
//   node scripts/sessions.mjs ~/Games/EEG-Season-8/data/logs
//
// Assumes the server's clock is UTC, which the itzg image's is unless TZ is set.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const dir = process.argv[2]
if (!dir) throw new Error('Which logs directory?')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAY = 86_400_000

// 2026-11-19-2.log.gz, in order, then latest.log.
const rotated = readdirSync(dir)
  .map((name) => ({ name, at: name.match(/^(\d{4}-\d{2}-\d{2})-(\d+)\.log\.gz$/) }))
  .filter((file) => file.at)
  .sort((a, b) => a.at[1].localeCompare(b.at[1]) || a.at[2] - b.at[2])
  .map((file) => ({ path: join(dir, file.name), day: Date.parse(file.at[1]) }))
const latest = join(dir, 'latest.log')
const files = [...rotated, { path: latest, day: Math.floor(statSync(latest).mtimeMs / DAY) * DAY, endsToday: true }]

const sessions = {}
const open = new Map()
let last = 0
const close = (name, at) => {
  if (open.has(name)) (sessions[name] ??= []).push([open.get(name), at])
  open.delete(name)
}
const closeAll = (at) => [...open.keys()].forEach((name) => close(name, at))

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
  lines.forEach((line, i) => {
    const t = times[i]
    if (!t) return
    const inDay = (t[4] * 3600 + t[5] * 60 + +t[6]) * 1000
    let at
    if (t[1]) at = Date.UTC(+t[3], MONTHS.indexOf(t[2]), +t[1]) + inDay
    else {
      if (inDay < before) day += DAY
      before = inDay
      at = day + inDay
    }
    if (line.includes('Starting minecraft server')) closeAll(last)
    else if (line.includes('Stopping server')) closeAll(at)
    else {
      const moved = line.match(/\]: (?:System chat: )?(\w{1,16}) (joined|left) the game$/)
      if (moved?.[2] === 'joined') {
        close(moved[1], at)
        open.set(moved[1], at)
      } else if (moved) close(moved[1], at)
    }
    last = at
  })
}
closeAll(last)
process.stdout.write(JSON.stringify(sessions))
