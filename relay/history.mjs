// What happened when, in SQLite: how much each player gained in each statistic in each hour
// (for graphs), and the rows of the activity feed. The relay calls gain() and note() as
// changes arrive; they collect in memory and are written out by flush() every few seconds.

import { DatabaseSync } from 'node:sqlite'

const HOUR = 3_600_000
/** More of the same from one player within this long adds to their feed row instead of starting another. */
const MERGE_MS = 20_000
/** How many feed rows every browser gets up front. */
const RECENT = 50
const KEEP_ACTIVITY_MS = 90 * 24 * HOUR

// The clocks that run every tick for everyone online. They'd be a permanent row each in the
// feed, so they're the one thing it leaves out; their gains are still recorded for the graphs.
const CLOCKS = new Set(['play_time', 'total_world_time', 'time_since_death', 'time_since_rest'].map((id) => `minecraft:${id}`))

/** Whether a changed statistic makes a feed row: everything does, bar the clocks. */
export function inFeed(type, key) {
  return !(type === 'minecraft:custom' && CLOCKS.has(key))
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
  const feedRow = 'SELECT a.id, p.uuid, p.name, a.type, a.stat, a.amount, a.at FROM activity a JOIN players p ON p.id = a.player_id'

  /** `${hour}\n${uuid}\n${type}\n${key}` → amount, waiting to be written. */
  const gains = new Map()
  const names = new Map()
  const catchUps = new Set()
  /** Feed rows changed since the last flush, by id. */
  const changed = new Map()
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
    if (gains.size + changed.size + catchUps.size + names.size === 0) return
    db.exec('BEGIN')
    try {
      for (const [entry, amount] of gains) {
        const [hour, uuid, type, key] = entry.split('\n')
        addGain.run(Number(hour), playerId(uuid), statId(type, key), amount)
      }
      for (const row of changed.values()) putActivity.run(row.id, playerId(row.uuid), row.type, row.stat, row.amount, row.at)
      for (const hour of catchUps) addCatchUp.run(hour)
      for (const uuid of [...names.keys()]) playerId(uuid)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    gains.clear()
    changed.clear()
    catchUps.clear()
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

    prune(now = Date.now()) {
      db.prepare('DELETE FROM activity WHERE at < ?').run(now - KEEP_ACTIVITY_MS)
    },

    close() {
      flush()
      db.close()
    },
  }
}
