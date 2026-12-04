#!/usr/bin/env node
// When everyone was on the server, read from its logs: { name: [[from, to], ...] } in
// milliseconds since 1970, on standard output. For relay/backfill.mjs, which spreads what was
// gained before the relay began recording over the time each player was actually playing.
//
//   node scripts/sessions.mjs ~/Games/EEG-Season-8/data/logs

import { logLines } from './logs.mjs'

const dir = process.argv[2]
if (!dir) throw new Error('Which logs directory?')

const sessions = {}
const open = new Map()
let last = 0
const close = (name, at) => {
  if (open.has(name)) (sessions[name] ??= []).push([open.get(name), at])
  open.delete(name)
}
const closeAll = (at) => [...open.keys()].forEach((name) => close(name, at))

for (const { at, line } of logLines(dir)) {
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
}
closeAll(last)
process.stdout.write(JSON.stringify(sessions))
