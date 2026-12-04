// What happened when, in SQLite: how much each player gained in each statistic in each hour
// (for graphs), the rows of the activity feed, and how the server coped minute by minute. The
// relay calls gain(), note() and perf() as things arrive; they collect in memory and are
// written out by flush() every few seconds.

import { DatabaseSync } from 'node:sqlite'

const HOUR = 3_600_000
/** More of the same from one player within this long adds to their feed row instead of starting another. */
const MERGE_MS = 20_000
/** How many feed rows every browser gets up front. */
const RECENT = 50
const KEEP_ACTIVITY_MS = 90 * 24 * HOUR
const MINUTE = 60_000
const KEEP_PERF_MS = 90 * 24 * HOUR
/** The columns of perf_minute after minute, in order: totals and extremes of that minute's samples. */
const PERF_COLUMNS = [
  'samples', 'ticking', 'tps_sum', 'tps_min', 'mspt_sum', 'mspt_max', 'cpu_sum', 'cpu_max',
  'heap_sum', 'heap_max', 'rss_sum', 'rss_max', 'gc_sum', 'players_max', 'chunks_sum', 'entities_sum',
]

// The clocks that run every tick for everyone online. They'd be a permanent row each in the
// feed, so they're the one thing it leaves out; their gains are still recorded for the graphs.
const CLOCKS = new Set(['play_time', 'total_world_time', 'time_since_death', 'time_since_rest'].map((id) => `minecraft:${id}`))

/** Whether a changed statistic makes a feed row: everything does, bar the clocks. */
export function inFeed(type, key) {
  return !(type === 'minecraft:custom' && CLOCKS.has(key))
}

/**
 * Whether a perf sample was taken with the game not ticking. Mods before live-stats 2.3.1 only
 * said so for /tick freeze, not for waiting for players: an empty server ticking at nothing
 * is that.
 */
export function pausedNow(sample) {
  return sample.paused || (sample.players === 0 && sample.tps < 1)
}

export function openHistory(file) {
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    -- The container's own filesystem is read-only, so sorting can't spill into /tmp.
    PRAGMA temp_store = MEMORY;
    CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY, uuid TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stats (id INTEGER PRIMARY KEY, type TEXT NOT NULL, key TEXT NOT NULL, UNIQUE (type, key));
    -- hour is hours since 1970, UTC. Ordered for "one statistic over a range of hours".
    CREATE TABLE IF NOT EXISTS gains_hour (
      hour INTEGER NOT NULL, player_id INTEGER NOT NULL, stat_id INTEGER NOT NULL, amount INTEGER NOT NULL,
      PRIMARY KEY (stat_id, hour, player_id)
    ) WITHOUT ROWID;
    -- Hours holding everything gained while the relay couldn't see the server.
    CREATE TABLE IF NOT EXISTS catch_ups (hour INTEGER PRIMARY KEY);
    -- The feed. type is a statistic's type with stat its entry, or 'join' or 'leave'; at is when it last grew.
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL, type TEXT NOT NULL, stat TEXT NOT NULL,
      amount INTEGER NOT NULL, at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS activity_player ON activity (player_id, id);
    -- How the server coped, a row per minute (minutes since 1970, UTC) from the mod's samples, one a
    -- second. ticking counts the samples taken while the game was running rather than paused
    -- (waiting for players, or frozen), and only those go into the tick figures.
    CREATE TABLE IF NOT EXISTS perf_minute (
      minute INTEGER PRIMARY KEY, samples INTEGER NOT NULL, ticking INTEGER NOT NULL,
      tps_sum REAL NOT NULL, tps_min REAL, mspt_sum REAL NOT NULL, mspt_max REAL,
      cpu_sum REAL NOT NULL, cpu_max REAL NOT NULL, heap_sum REAL NOT NULL, heap_max INTEGER NOT NULL,
      rss_sum REAL NOT NULL, rss_max INTEGER NOT NULL, gc_sum INTEGER NOT NULL,
      players_max INTEGER NOT NULL, chunks_sum REAL NOT NULL, entities_sum REAL NOT NULL
    ) WITHOUT ROWID;
    -- Whether the server was up, a row per minute, kept for good (perf_minute goes after 90 days):
    -- seconds of it running and paused; the rest of the minute it was off, or out of sight.
    CREATE TABLE IF NOT EXISTS uptime_minute (minute INTEGER PRIMARY KEY, running INTEGER NOT NULL, paused INTEGER NOT NULL) WITHOUT ROWID;
    -- estimated_before: when the relay's own record begins, if backfill.mjs has filled in before it.
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value) WITHOUT ROWID;
  `)

  const playerIds = new Map(db.prepare('SELECT uuid, id FROM players').all().map((row) => [row.uuid, row.id]))
  const statIds = new Map(db.prepare('SELECT type, key, id FROM stats').all().map((row) => [`${row.type}\n${row.key}`, row.id]))
  const insertPlayer = db.prepare('INSERT INTO players (uuid, name) VALUES (?, ?) ON CONFLICT (uuid) DO UPDATE SET name = excluded.name RETURNING id')
  const insertStat = db.prepare('INSERT INTO stats (type, key) VALUES (?, ?) ON CONFLICT (type, key) DO UPDATE SET type = type RETURNING id')
  const addGain = db.prepare(
    'INSERT INTO gains_hour (hour, player_id, stat_id, amount) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET amount = amount + excluded.amount',
  )
  const putActivity = db.prepare(
    'INSERT INTO activity (id, player_id, type, stat, amount, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET amount = excluded.amount, at = excluded.at',
  )
  const addCatchUp = db.prepare('INSERT OR IGNORE INTO catch_ups (hour) VALUES (?)')
  // Each minute is kept whole in memory until it's over, so writing it again replaces it.
  const putPerf = db.prepare(
    `INSERT OR REPLACE INTO perf_minute (minute, ${PERF_COLUMNS.join(', ')}) VALUES (?${', ?'.repeat(PERF_COLUMNS.length)})`,
  )
  const putUptime = db.prepare('INSERT OR REPLACE INTO uptime_minute (minute, running, paused) VALUES (?, ?, ?)')
  const feedRow = 'SELECT a.id, p.uuid, p.name, a.type, a.stat, a.amount, a.at FROM activity a JOIN players p ON p.id = a.player_id'

  /** `${hour}\n${uuid}\n${type}\n${key}` → amount, waiting to be written. */
  const gains = new Map()
  const names = new Map()
  const catchUps = new Set()
  /** Feed rows changed since the last flush, by id. */
  const changed = new Map()
  /** minute → that minute's totals so far, by PERF_COLUMNS name. */
  const perfMinutes = new Map()
  /** Most recently changed first. */
  let recent = db.prepare(`${feedRow} ORDER BY a.id DESC LIMIT ?`).all(RECENT).sort((a, b) => b.at - a.at || b.id - a.id)
  let nextId = (db.prepare('SELECT MAX(id) AS id FROM activity').get().id ?? 0) + 1

  const playerId = (uuid) => {
    if (names.has(uuid) || !playerIds.has(uuid)) playerIds.set(uuid, insertPlayer.get(uuid, names.get(uuid) ?? uuid.slice(0, 8)).id)
    names.delete(uuid)
    return playerIds.get(uuid)
  }
  const statId = (type, key) => {
    const name = `${type}\n${key}`
    if (!statIds.has(name)) statIds.set(name, insertStat.get(type, key).id)
    return statIds.get(name)
  }

  function flush() {
    if (gains.size + changed.size + catchUps.size + names.size + perfMinutes.size === 0) return
    db.exec('BEGIN')
    try {
      for (const [entry, amount] of gains) {
        const [hour, uuid, type, key] = entry.split('\n')
        addGain.run(Number(hour), playerId(uuid), statId(type, key), amount)
      }
      for (const row of changed.values()) putActivity.run(row.id, playerId(row.uuid), row.type, row.stat, row.amount, row.at)
      for (const hour of catchUps) addCatchUp.run(hour)
      for (const uuid of [...names.keys()]) playerId(uuid)
      for (const [minute, totals] of perfMinutes) {
        putPerf.run(minute, ...PERF_COLUMNS.map((column) => totals[column]))
        putUptime.run(minute, totals.ticking, totals.samples - totals.ticking)
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    gains.clear()
    changed.clear()
    catchUps.clear()
    // The current minute stays, to keep adding to.
    const current = Math.floor(Date.now() / MINUTE)
    for (const minute of perfMinutes.keys()) if (minute < current) perfMinutes.delete(minute)
  }

  return {
    flush,

    /** A player's current name, to be stored with whatever is written next. */
    named(uuid, name) {
      names.set(uuid, name)
    },

    /** amount more of a statistic for a player, at a time in milliseconds. */
    gain(uuid, type, key, amount, at) {
      const entry = `${Math.floor(at / HOUR)}\n${uuid}\n${type}\n${key}`
      gains.set(entry, (gains.get(entry) ?? 0) + amount)
    },

    /** Marks the hour of a time as holding gains from while the server was out of sight. */
    caughtUp(at) {
      catchUps.add(Math.floor(at / HOUR))
    },

    /** Adds to the feed, or to the same thing's row if it's still fresh, which then moves to the top. Returns the row to announce. */
    note(player, type, stat, amount, at) {
      const counted = type !== 'join' && type !== 'leave'
      const open = counted && recent.find((row) => row.uuid === player.uuid && row.type === type && row.stat === stat && at - row.at < MERGE_MS)
      const row = open ? Object.assign(open, { amount: open.amount + amount, at }) : { id: nextId++, uuid: player.uuid, name: player.name, type, stat, amount, at }
      recent = [row, ...recent.filter((r) => r !== row)].slice(0, RECENT)
      changed.set(row.id, row)
      return row
    },

    recent: () => recent,

    /** Older feed rows than `before` (an id), newest first, optionally one player's. */
    activity({ before = Number.MAX_SAFE_INTEGER, limit = 50, uuid }) {
      flush()
      return uuid
        ? db.prepare(`${feedRow} WHERE a.id < ? AND p.uuid = ? ORDER BY a.id DESC LIMIT ?`).all(before, uuid, limit)
        : db.prepare(`${feedRow} WHERE a.id < ? ORDER BY a.id DESC LIMIT ?`).all(before, limit)
    },

    /**
     * Hourly gains between two times, per player: one statistic, or with no key a whole type
     * added together. Also which of those hours were catch-ups, and when recording began.
     */
    gains({ type, key, from, to }) {
      flush()
      const range = [Math.floor(from / HOUR), Math.floor(to / HOUR)]
      const rows = db
        .prepare(
          `SELECT g.hour, p.uuid, SUM(g.amount) AS amount FROM gains_hour g
           JOIN stats s ON s.id = g.stat_id JOIN players p ON p.id = g.player_id
           WHERE s.type = ? AND (? IS NULL OR s.key = ?) AND g.hour BETWEEN ? AND ?
           GROUP BY g.hour, p.uuid ORDER BY g.hour`,
        )
        .all(type, key ?? null, key ?? null, ...range)
      return {
        hours: rows.map((row) => [row.hour, row.uuid, row.amount]),
        caughtUp: db.prepare('SELECT hour FROM catch_ups WHERE hour BETWEEN ? AND ?').all(...range).map((row) => row.hour),
        since: (db.prepare('SELECT MIN(hour) AS hour FROM gains_hour').get().hour ?? Math.floor(Date.now() / HOUR)) * HOUR,
        estimatedBefore: db.prepare("SELECT value FROM meta WHERE key = 'estimated_before'").get()?.value,
      }
    },

    /** One of the mod's once-a-second samples of how the server is coping. */
    perf(sample) {
      const minute = Math.floor(sample.at / MINUTE)
      let t = perfMinutes.get(minute)
      if (!t) {
        t = db.prepare('SELECT * FROM perf_minute WHERE minute = ?').get(minute) ?? Object.fromEntries(PERF_COLUMNS.map((c) => [c, 0]))
        perfMinutes.set(minute, t)
      }
      const ticking = !pausedNow(sample)
      t.samples++
      t.cpu_sum += sample.cpu
      t.cpu_max = Math.max(t.cpu_max, sample.cpu)
      t.heap_sum += sample.heapUsed
      t.heap_max = Math.max(t.heap_max, sample.heapUsed)
      t.rss_sum += sample.rss
      t.rss_max = Math.max(t.rss_max, sample.rss)
      t.gc_sum += sample.gcMs
      t.players_max = Math.max(t.players_max, sample.players)
      t.chunks_sum += sample.chunks
      t.entities_sum += sample.entities
      if (ticking) {
        t.ticking++
        t.tps_sum += sample.tps
        t.tps_min = t.ticking === 1 ? sample.tps : Math.min(t.tps_min, sample.tps)
        t.mspt_sum += sample.mspt
        t.mspt_max = Math.max(t.mspt_max ?? 0, sample.msptMax)
      }
    },

    /**
     * How the server coped between two times, in buckets of `step` minutes: averages, with the
     * worst moment of each bucket beside them. Tick figures are null for a bucket that was
     * paused throughout; buckets with no samples at all (the server off) are left out.
     */
    perfRange({ from, to, step }) {
      flush()
      const rows = db
        .prepare(
          `SELECT (minute / CAST(:step AS INTEGER)) * :step AS minute, SUM(samples) AS samples, SUM(ticking) AS ticking,
             SUM(tps_sum) / NULLIF(SUM(ticking), 0) AS tps, MIN(tps_min) AS tpsMin,
             SUM(mspt_sum) / NULLIF(SUM(ticking), 0) AS mspt, MAX(mspt_max) AS msptMax,
             SUM(cpu_sum) / SUM(samples) AS cpu, MAX(cpu_max) AS cpuMax,
             SUM(heap_sum) / SUM(samples) AS heap, MAX(heap_max) AS heapMax,
             SUM(rss_sum) / SUM(samples) AS rss, MAX(rss_max) AS rssMax,
             SUM(gc_sum) * 1.0 / SUM(samples) AS gcMs, MAX(players_max) AS players,
             SUM(chunks_sum) / SUM(samples) AS chunks, SUM(entities_sum) / SUM(samples) AS entities
           FROM perf_minute WHERE minute BETWEEN :from AND :to
           GROUP BY minute / CAST(:step AS INTEGER) ORDER BY minute`,
        )
        .all({ step, from: Math.floor(from / MINUTE), to: Math.floor(to / MINUTE) })
      const since = db.prepare('SELECT MIN(minute) AS minute FROM perf_minute').get().minute
      return { step, rows, since: since === null ? null : since * MINUTE }
    },

    /**
     * Whether the server was running, paused or off between two times, in buckets of `step`
     * minutes: [first minute, seconds running, seconds paused], buckets it was off throughout left out.
     */
    uptime({ from, to, step }) {
      flush()
      const rows = db
        .prepare(
          `SELECT (minute / CAST(:step AS INTEGER)) * :step AS minute, SUM(running) AS running, SUM(paused) AS paused
           FROM uptime_minute WHERE minute BETWEEN :from AND :to GROUP BY minute / CAST(:step AS INTEGER) ORDER BY minute`,
        )
        .all({ step, from: Math.floor(from / MINUTE), to: Math.floor(to / MINUTE) })
      const since = db.prepare('SELECT MIN(minute) AS minute FROM uptime_minute').get().minute
      return { step, rows: rows.map((row) => [row.minute, row.running, row.paused]), since: since === null ? null : since * MINUTE }
    },

    prune(now = Date.now()) {
      db.prepare('DELETE FROM activity WHERE at < ?').run(now - KEEP_ACTIVITY_MS)
      db.prepare('DELETE FROM perf_minute WHERE minute < ?').run(Math.floor((now - KEEP_PERF_MS) / MINUTE))
    },

    close() {
      flush()
      db.close()
    },
  }
}
