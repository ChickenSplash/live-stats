#!/usr/bin/env node
// When the server was up, read from its logs: [[from, to, 'running' | 'paused'], ...] in
// milliseconds since 1970, on standard output; any other time it was off. For
// relay/backfill-uptime.mjs, which fills in the on, paused and off bands of the graphs from
// before the relay recorded them itself.
//
//   node scripts/uptime.mjs ~/Games/EEG-Season-8/data/logs

import { logLines } from './logs.mjs'

const dir = process.argv[2]
if (!dir) throw new Error('Which logs directory?')

const spans = []
/** The span going on now: { from, state }, or null while off. */
let current = null
let last = 0
const end = (at) => {
  if (current && at > current.from) spans.push([current.from, at, current.state])
  current = null
}
const begin = (at, state) => {
  end(at)
  current = { from: at, state }
}

for (const { at, line } of logLines(dir)) {
  // A start with a span still going means the last run ended without saying (a crash): it
  // stopped with its last line.
  if (line.includes('Starting minecraft server')) end(last)
  else if (/\]: Done \([\d.]+s\)!/.test(line)) begin(at, 'running')
  else if (line.includes('Server empty for') && line.endsWith('pausing')) begin(at, 'paused')
  else if (current?.state === 'paused' && / joined the game$/.test(line)) begin(at, 'running')
  else if (line.includes('Stopping server')) end(at)
  last = at
}
end(last)
process.stdout.write(JSON.stringify(spans))
