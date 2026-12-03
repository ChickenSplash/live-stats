// The chat's memory, in its own SQLite file beside the history: every line the mod sends (what
// players said, in game or from the site, and the server's own lines such as deaths), and the
// site's sign-ins. Lines are kept for good; sign-ins end after SESSION_MS. A sign-in is a random token in the browser's cookie; only its hash is kept.

import { createHash, randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const DAY = 86_400_000
export const SESSION_MS = 180 * DAY
/** How many lines every browser gets up front. */
const RECENT = 100
const KINDS = new Set(['chat', 'web', 'game'])

const hash = (token) => createHash('sha256').update(token).digest('hex')

/** A line as the mod sent it, or null if it isn't one. */
export function chatLine(data) {
  if (!KINDS.has(data?.kind)) return null
  if (data.kind === 'game') return Array.isArray(data.runs) ? { kind: 'game', runs: data.runs } : null
  const sound = typeof data.uuid === 'string' && typeof data.name === 'string' && typeof data.text === 'string'
  return sound ? { kind: data.kind, uuid: data.uuid, name: data.name, text: data.text } : null
}

export function openChat(file) {
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    -- kind is chat (said in game), web (said on the site) or game (the server's own, as styled runs).
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, uuid TEXT, name TEXT, text TEXT, runs TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, uuid TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_uuid ON sessions (uuid);
  `)
  const insert = db.prepare('INSERT INTO messages (at, kind, uuid, name, text, runs) VALUES (?, ?, ?, ?, ?, ?)')
  const before = db.prepare('SELECT * FROM messages WHERE id < ? ORDER BY id DESC LIMIT ?')
  const findSession = db.prepare('SELECT * FROM sessions WHERE hash = ? AND created > ?')
  const useSession = db.prepare('UPDATE sessions SET used = ? WHERE hash = ?')
  const addSession = db.prepare('INSERT INTO sessions (hash, uuid, name, created, used) VALUES (?, ?, ?, ?, ?)')
  const dropSession = db.prepare('DELETE FROM sessions WHERE hash = ?')
  const dropSessions = db.prepare('DELETE FROM sessions WHERE uuid = ?')

  const row = ({ id, at, kind, uuid, name, text, runs }) =>
    kind === 'game' ? { id, at, kind, runs: JSON.parse(runs) } : { id, at, kind, uuid, name, text }

  return {
    /** Keeps a line from the mod, and gives it back with its id and time. */
    add(line, at) {
      const runs = line.runs ? JSON.stringify(line.runs) : null
      const { lastInsertRowid } = insert.run(at, line.kind, line.uuid ?? null, line.name ?? null, line.text ?? null, runs)
      return { id: Number(lastInsertRowid), at, ...line }
    },
    /** The latest lines, oldest first. */
    recent: () => before.all(Number.MAX_SAFE_INTEGER, RECENT).map(row).reverse(),
    /** Lines before the one with this id, oldest first. */
    older: (id, limit) => before.all(id, limit).map(row).reverse(),

    /** A new sign-in: the token for the cookie. */
    signIn(uuid, name) {
      const token = randomBytes(32).toString('base64url')
      const now = Date.now()
      addSession.run(hash(token), uuid, name, now, now)
      return token
    },
    /** Who a cookie's token belongs to, if it's still good. */
    session(token) {
      if (!token) return undefined
      const key = hash(token)
      const found = findSession.get(key, Date.now() - SESSION_MS)
      if (found) useSession.run(Date.now(), key)
      return found
    },
    signOut: (token) => dropSession.run(hash(token)),
    /** Everywhere: /web signout in game, or no longer allowed on the server. */
    signOutEverywhere: (uuid) => dropSessions.run(uuid),

    /** Forgets sign-ins past their time. The chat itself is never pruned. */
    prune() {
      db.prepare('DELETE FROM sessions WHERE created < ?').run(Date.now() - SESSION_MS)
    },
  }
}
