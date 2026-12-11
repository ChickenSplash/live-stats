package dev.chickensplash.livestats.site;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Types;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * What happened when, in SQLite ({@code history.db}): how much each player gained in each
 * statistic in each hour (for graphs), the rows of the activity feed, and how the server coped
 * minute by minute. {@link Site} calls gain(), note() and perf() as things arrive; they collect in
 * memory and are written out by flush() every few seconds. The same file the Node relay kept, so
 * an old one carries straight over.
 */
final class History implements AutoCloseable {
    static final long HOUR = 3_600_000;
    static final long MINUTE = 60_000;
    /** More of the same from one player within this long adds to their feed row instead of starting another. */
    private static final long MERGE_MS = 20_000;
    /** How many feed rows every browser gets up front. */
    private static final int RECENT = 50;
    private static final long KEEP_ACTIVITY_MS = 90 * 24 * HOUR;
    private static final long KEEP_PERF_MS = 90 * 24 * HOUR;
    /** The columns of perf_minute after minute, in order: totals and extremes of that minute's samples. */
    private static final String[] PERF_COLUMNS = {
        "samples", "ticking", "tps_sum", "tps_min", "mspt_sum", "mspt_max", "cpu_sum", "cpu_max",
        "heap_sum", "heap_max", "rss_sum", "rss_max", "gc_sum", "players_max", "chunks_sum", "entities_sum",
    };
    /**
     * The clocks that run every tick for everyone online. They'd be a permanent row each in the
     * feed, so they're the one thing it leaves out; their gains are still recorded for the graphs.
     */
    private static final Set<String> CLOCKS = Set.of(
        "minecraft:play_time", "minecraft:total_world_time", "minecraft:time_since_death", "minecraft:time_since_rest");

    /** Whether a changed statistic makes a feed row: everything does, bar the clocks. */
    static boolean inFeed(String type, String key) {
        return !(type.equals("minecraft:custom") && CLOCKS.contains(key));
    }

    /**
     * Whether a perf sample was taken with the game not ticking: paused on purpose, or (from mods
     * before 2.3.1) an empty server ticking at nothing.
     */
    static boolean pausedNow(JsonObject sample) {
        boolean paused = sample.has("paused") && sample.get("paused").getAsBoolean();
        return paused || (number(sample, "players") == 0 && number(sample, "tps") < 1);
    }

    static double number(JsonObject json, String key) {
        JsonElement value = json.get(key);
        return value == null || !value.isJsonPrimitive() ? 0 : value.getAsDouble();
    }

    /** A feed row: a statistic's type with stat its entry, or "join" or "leave"; at is when it last grew. */
    static final class Row {
        final long id;
        final String uuid;
        final String name;
        final String type;
        final String stat;
        long amount;
        long at;

        Row(long id, String uuid, String name, String type, String stat, long amount, long at) {
            this.id = id;
            this.uuid = uuid;
            this.name = name;
            this.type = type;
            this.stat = stat;
            this.amount = amount;
            this.at = at;
        }

        JsonObject json() {
            JsonObject json = new JsonObject();
            json.addProperty("id", id);
            json.addProperty("uuid", uuid);
            json.addProperty("name", name);
            json.addProperty("type", type);
            json.addProperty("stat", stat);
            json.addProperty("amount", amount);
            json.addProperty("at", at);
            return json;
        }
    }

    private record GainKey(long hour, String uuid, String type, String key) {}

    private final Connection db;
    private final Map<String, Long> playerIds = new HashMap<>();
    private final Map<String, Long> statIds = new HashMap<>();
    /** Waiting to be written. */
    private final Map<GainKey, Long> gains = new HashMap<>();
    private final Map<String, String> names = new HashMap<>();
    private final Set<Long> catchUps = new LinkedHashSet<>();
    /** Feed rows changed since the last flush, by id. */
    private final Map<Long, Row> changed = new LinkedHashMap<>();
    /** minute → that minute's totals so far, by PERF_COLUMNS name; null for tps_min and mspt_max not yet set. */
    private final Map<Long, Map<String, Double>> perfMinutes = new HashMap<>();
    /** Most recently changed first. */
    private List<Row> recent = new ArrayList<>();
    private long nextId;

    History(Path file) throws SQLException {
        db = DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath());
        try (Statement s = db.createStatement()) {
            s.execute("PRAGMA journal_mode = WAL");
            s.execute("PRAGMA synchronous = NORMAL");
            s.execute("PRAGMA temp_store = MEMORY");
            s.execute("CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY, uuid TEXT NOT NULL UNIQUE, name TEXT NOT NULL)");
            s.execute("CREATE TABLE IF NOT EXISTS stats (id INTEGER PRIMARY KEY, type TEXT NOT NULL, key TEXT NOT NULL, UNIQUE (type, key))");
            // hour is hours since 1970, UTC. Ordered for "one statistic over a range of hours".
            s.execute("""
                CREATE TABLE IF NOT EXISTS gains_hour (
                  hour INTEGER NOT NULL, player_id INTEGER NOT NULL, stat_id INTEGER NOT NULL, amount INTEGER NOT NULL,
                  PRIMARY KEY (stat_id, hour, player_id)
                ) WITHOUT ROWID""");
            // Hours holding everything gained while nobody could see the server.
            s.execute("CREATE TABLE IF NOT EXISTS catch_ups (hour INTEGER PRIMARY KEY)");
            s.execute("""
                CREATE TABLE IF NOT EXISTS activity (
                  id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL, type TEXT NOT NULL, stat TEXT NOT NULL,
                  amount INTEGER NOT NULL, at INTEGER NOT NULL
                )""");
            s.execute("CREATE INDEX IF NOT EXISTS activity_player ON activity (player_id, id)");
            // A row per minute (minutes since 1970, UTC); ticking counts samples taken while the game ran.
            s.execute("""
                CREATE TABLE IF NOT EXISTS perf_minute (
                  minute INTEGER PRIMARY KEY, samples INTEGER NOT NULL, ticking INTEGER NOT NULL,
                  tps_sum REAL NOT NULL, tps_min REAL, mspt_sum REAL NOT NULL, mspt_max REAL,
                  cpu_sum REAL NOT NULL, cpu_max REAL NOT NULL, heap_sum REAL NOT NULL, heap_max INTEGER NOT NULL,
                  rss_sum REAL NOT NULL, rss_max INTEGER NOT NULL, gc_sum INTEGER NOT NULL,
                  players_max INTEGER NOT NULL, chunks_sum REAL NOT NULL, entities_sum REAL NOT NULL
                ) WITHOUT ROWID""");
            // Seconds of each minute running and paused, kept for good; the rest it was off.
            s.execute("CREATE TABLE IF NOT EXISTS uptime_minute (minute INTEGER PRIMARY KEY, running INTEGER NOT NULL, paused INTEGER NOT NULL) WITHOUT ROWID");
            // estimated_before: when the record proper begins, if backfill.mjs filled in before it.
            s.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value) WITHOUT ROWID");
            try (ResultSet rs = s.executeQuery("SELECT uuid, id FROM players")) {
                while (rs.next()) playerIds.put(rs.getString(1), rs.getLong(2));
            }
            try (ResultSet rs = s.executeQuery("SELECT type, key, id FROM stats")) {
                while (rs.next()) statIds.put(rs.getString(1) + "\n" + rs.getString(2), rs.getLong(3));
            }
            try (ResultSet rs = s.executeQuery("SELECT MAX(id) FROM activity")) {
                nextId = (rs.next() ? rs.getLong(1) : 0) + 1;
            }
        }
        try (PreparedStatement q = db.prepareStatement(FEED_ROW + " ORDER BY a.id DESC LIMIT ?")) {
            q.setInt(1, RECENT);
            recent = rows(q);
        }
        recent.sort((a, b) -> a.at != b.at ? Long.compare(b.at, a.at) : Long.compare(b.id, a.id));
    }

    private static final String FEED_ROW = "SELECT a.id, p.uuid, p.name, a.type, a.stat, a.amount, a.at FROM activity a JOIN players p ON p.id = a.player_id";

    private static List<Row> rows(PreparedStatement q) throws SQLException {
        List<Row> rows = new ArrayList<>();
        try (ResultSet rs = q.executeQuery()) {
            while (rs.next()) {
                rows.add(new Row(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5), rs.getLong(6), rs.getLong(7)));
            }
        }
        return rows;
    }

    private long playerId(String uuid) throws SQLException {
        String name = names.remove(uuid);
        if (name != null || !playerIds.containsKey(uuid)) {
            try (PreparedStatement q = db.prepareStatement(
                "INSERT INTO players (uuid, name) VALUES (?, ?) ON CONFLICT (uuid) DO UPDATE SET name = excluded.name RETURNING id")) {
                q.setString(1, uuid);
                q.setString(2, name != null ? name : uuid.substring(0, Math.min(8, uuid.length())));
                try (ResultSet rs = q.executeQuery()) {
                    rs.next();
                    playerIds.put(uuid, rs.getLong(1));
                }
            }
        }
        return playerIds.get(uuid);
    }

    private long statId(String type, String key) throws SQLException {
        String name = type + "\n" + key;
        Long id = statIds.get(name);
        if (id != null) return id;
        try (PreparedStatement q = db.prepareStatement(
            "INSERT INTO stats (type, key) VALUES (?, ?) ON CONFLICT (type, key) DO UPDATE SET type = type RETURNING id")) {
            q.setString(1, type);
            q.setString(2, key);
            try (ResultSet rs = q.executeQuery()) {
                rs.next();
                statIds.put(name, rs.getLong(1));
            }
        }
        return statIds.get(name);
    }

    synchronized void flush() throws SQLException {
        if (gains.size() + changed.size() + catchUps.size() + names.size() + perfMinutes.size() == 0) return;
        db.setAutoCommit(false);
        try {
            try (PreparedStatement add = db.prepareStatement(
                "INSERT INTO gains_hour (hour, player_id, stat_id, amount) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET amount = amount + excluded.amount")) {
                for (Map.Entry<GainKey, Long> e : gains.entrySet()) {
                    GainKey k = e.getKey();
                    add.setLong(1, k.hour());
                    add.setLong(2, playerId(k.uuid()));
                    add.setLong(3, statId(k.type(), k.key()));
                    add.setLong(4, e.getValue());
                    add.executeUpdate();
                }
            }
            try (PreparedStatement put = db.prepareStatement(
                "INSERT INTO activity (id, player_id, type, stat, amount, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET amount = excluded.amount, at = excluded.at")) {
                for (Row row : changed.values()) {
                    put.setLong(1, row.id);
                    put.setLong(2, playerId(row.uuid));
                    put.setString(3, row.type);
                    put.setString(4, row.stat);
                    put.setLong(5, row.amount);
                    put.setLong(6, row.at);
                    put.executeUpdate();
                }
            }
            try (PreparedStatement add = db.prepareStatement("INSERT OR IGNORE INTO catch_ups (hour) VALUES (?)")) {
                for (long hour : catchUps) {
                    add.setLong(1, hour);
                    add.executeUpdate();
                }
            }
            for (String uuid : new ArrayList<>(names.keySet())) playerId(uuid);
            String columns = String.join(", ", PERF_COLUMNS);
            try (PreparedStatement perf = db.prepareStatement(
                    "INSERT OR REPLACE INTO perf_minute (minute, " + columns + ") VALUES (?" + ", ?".repeat(PERF_COLUMNS.length) + ")");
                PreparedStatement uptime = db.prepareStatement("INSERT OR REPLACE INTO uptime_minute (minute, running, paused) VALUES (?, ?, ?)")) {
                for (Map.Entry<Long, Map<String, Double>> e : perfMinutes.entrySet()) {
                    Map<String, Double> t = e.getValue();
                    perf.setLong(1, e.getKey());
                    for (int i = 0; i < PERF_COLUMNS.length; i++) {
                        Double v = t.get(PERF_COLUMNS[i]);
                        if (v == null) perf.setNull(i + 2, Types.REAL);
                        else perf.setDouble(i + 2, v);
                    }
                    perf.executeUpdate();
                    uptime.setLong(1, e.getKey());
                    uptime.setLong(2, t.get("ticking").longValue());
                    uptime.setLong(3, (long) (t.get("samples") - t.get("ticking")));
                    uptime.executeUpdate();
                }
            }
            db.commit();
        } catch (SQLException | RuntimeException e) {
            db.rollback();
            throw e;
        } finally {
            db.setAutoCommit(true);
        }
        gains.clear();
        changed.clear();
        catchUps.clear();
        // The current minute stays, to keep adding to.
        long current = System.currentTimeMillis() / MINUTE;
        perfMinutes.keySet().removeIf(minute -> minute < current);
    }

    /** A player's current name, to be stored with whatever is written next. */
    synchronized void named(String uuid, String name) {
        names.put(uuid, name);
    }

    /** amount more of a statistic for a player, at a time in milliseconds. */
    synchronized void gain(String uuid, String type, String key, long amount, long at) {
        gains.merge(new GainKey(at / HOUR, uuid, type, key), amount, Long::sum);
    }

    /** Marks the hour of a time as holding gains from while the server was out of sight. */
    synchronized void caughtUp(long at) {
        catchUps.add(at / HOUR);
    }

    /** Adds to the feed, or to the same thing's row if it's still fresh, which then moves to the top. Returns the row to announce. */
    synchronized Row note(String uuid, String name, String type, String stat, long amount, long at) {
        boolean counted = !type.equals("join") && !type.equals("leave");
        Row row = null;
        if (counted) {
            for (Row r : recent) {
                if (r.uuid.equals(uuid) && r.type.equals(type) && r.stat.equals(stat) && at - r.at < MERGE_MS) {
                    row = r;
                    break;
                }
            }
        }
        if (row != null) {
            row.amount += amount;
            row.at = at;
        } else {
            row = new Row(nextId++, uuid, name, type, stat, amount, at);
        }
        List<Row> next = new ArrayList<>(RECENT);
        next.add(row);
        for (Iterator<Row> it = recent.iterator(); it.hasNext() && next.size() < RECENT; ) {
            Row r = it.next();
            if (r != row) next.add(r);
        }
        recent = next;
        changed.put(row.id, row);
        return row;
    }

    synchronized JsonArray recent() {
        JsonArray rows = new JsonArray();
        for (Row row : recent) rows.add(row.json());
        return rows;
    }

    /** Older feed rows than `before` (an id), newest first, optionally one player's. */
    synchronized JsonArray activity(long before, int limit, String uuid) throws SQLException {
        flush();
        String sql = FEED_ROW + (uuid == null ? " WHERE a.id < ?" : " WHERE a.id < ? AND p.uuid = ?") + " ORDER BY a.id DESC LIMIT ?";
        try (PreparedStatement q = db.prepareStatement(sql)) {
            int i = 1;
            q.setLong(i++, before);
            if (uuid != null) q.setString(i++, uuid);
            q.setInt(i, limit);
            JsonArray rows = new JsonArray();
            for (Row row : rows(q)) rows.add(row.json());
            return rows;
        }
    }

    /** Hourly gains between two times, per player: one statistic, or with no key a whole type added together. */
    synchronized JsonObject gains(String type, String key, long from, long to) throws SQLException {
        flush();
        long first = from / HOUR;
        long last = to / HOUR;
        JsonArray hours = new JsonArray();
        try (PreparedStatement q = db.prepareStatement("""
                SELECT g.hour, p.uuid, SUM(g.amount) FROM gains_hour g
                JOIN stats s ON s.id = g.stat_id JOIN players p ON p.id = g.player_id
                WHERE s.type = ? AND (? IS NULL OR s.key = ?) AND g.hour BETWEEN ? AND ?
                GROUP BY g.hour, p.uuid ORDER BY g.hour""")) {
            q.setString(1, type);
            q.setString(2, key);
            q.setString(3, key);
            q.setLong(4, first);
            q.setLong(5, last);
            try (ResultSet rs = q.executeQuery()) {
                while (rs.next()) {
                    JsonArray row = new JsonArray();
                    row.add(rs.getLong(1));
                    row.add(rs.getString(2));
                    row.add(rs.getLong(3));
                    hours.add(row);
                }
            }
        }
        JsonArray caughtUp = new JsonArray();
        try (PreparedStatement q = db.prepareStatement("SELECT hour FROM catch_ups WHERE hour BETWEEN ? AND ?")) {
            q.setLong(1, first);
            q.setLong(2, last);
            try (ResultSet rs = q.executeQuery()) {
                while (rs.next()) caughtUp.add(rs.getLong(1));
            }
        }
        JsonObject result = new JsonObject();
        result.add("hours", hours);
        result.add("caughtUp", caughtUp);
        Long since = single("SELECT MIN(hour) FROM gains_hour");
        result.addProperty("since", (since == null ? System.currentTimeMillis() / HOUR : since) * HOUR);
        try (PreparedStatement q = db.prepareStatement("SELECT value FROM meta WHERE key = 'estimated_before'");
            ResultSet rs = q.executeQuery()) {
            if (rs.next() && rs.getObject(1) != null) result.addProperty("estimatedBefore", rs.getLong(1));
        }
        return result;
    }

    private Long single(String sql) throws SQLException {
        try (PreparedStatement q = db.prepareStatement(sql); ResultSet rs = q.executeQuery()) {
            if (!rs.next()) return null;
            long value = rs.getLong(1);
            return rs.wasNull() ? null : value;
        }
    }

    /** One of the mod's once-a-second samples of how the server is coping; at is set by the site. */
    synchronized void perf(JsonObject sample) throws SQLException {
        long minute = sample.get("at").getAsLong() / MINUTE;
        Map<String, Double> t = perfMinutes.get(minute);
        if (t == null) {
            t = new HashMap<>();
            try (PreparedStatement q = db.prepareStatement("SELECT * FROM perf_minute WHERE minute = ?")) {
                q.setLong(1, minute);
                try (ResultSet rs = q.executeQuery()) {
                    if (rs.next()) {
                        for (String c : PERF_COLUMNS) {
                            double v = rs.getDouble(c);
                            t.put(c, rs.wasNull() ? null : v);
                        }
                    }
                }
            }
            for (String c : PERF_COLUMNS) {
                if (!t.containsKey(c)) t.put(c, c.equals("tps_min") || c.equals("mspt_max") ? null : 0.0);
            }
            perfMinutes.put(minute, t);
        }
        double cpu = number(sample, "cpu");
        double heap = number(sample, "heapUsed");
        double rss = number(sample, "rss");
        t.merge("samples", 1.0, Double::sum);
        t.merge("cpu_sum", cpu, Double::sum);
        t.merge("cpu_max", cpu, Math::max);
        t.merge("heap_sum", heap, Double::sum);
        t.merge("heap_max", heap, Math::max);
        t.merge("rss_sum", rss, Double::sum);
        t.merge("rss_max", rss, Math::max);
        t.merge("gc_sum", number(sample, "gcMs"), Double::sum);
        t.merge("players_max", number(sample, "players"), Math::max);
        t.merge("chunks_sum", number(sample, "chunks"), Double::sum);
        t.merge("entities_sum", number(sample, "entities"), Double::sum);
        if (!pausedNow(sample)) {
            double tps = number(sample, "tps");
            t.merge("ticking", 1.0, Double::sum);
            t.merge("tps_sum", tps, Double::sum);
            t.put("tps_min", t.get("ticking") == 1 || t.get("tps_min") == null ? tps : Math.min(t.get("tps_min"), tps));
            t.merge("mspt_sum", number(sample, "mspt"), Double::sum);
            Double max = t.get("mspt_max");
            t.put("mspt_max", Math.max(max == null ? 0 : max, number(sample, "msptMax")));
        }
    }

    /**
     * How the server coped between two times, in buckets of `step` minutes: averages, with the
     * worst moment of each bucket beside them. Tick figures are null for a bucket that was
     * paused throughout; buckets with no samples at all are left out.
     */
    synchronized JsonObject perfRange(long from, long to, int step) throws SQLException {
        flush();
        JsonArray rows = new JsonArray();
        try (PreparedStatement q = db.prepareStatement("""
                SELECT (minute / ?) * ? AS minute, SUM(samples) AS samples, SUM(ticking) AS ticking,
                  SUM(tps_sum) / NULLIF(SUM(ticking), 0) AS tps, MIN(tps_min) AS tpsMin,
                  SUM(mspt_sum) / NULLIF(SUM(ticking), 0) AS mspt, MAX(mspt_max) AS msptMax,
                  SUM(cpu_sum) / SUM(samples) AS cpu, MAX(cpu_max) AS cpuMax,
                  SUM(heap_sum) / SUM(samples) AS heap, MAX(heap_max) AS heapMax,
                  SUM(rss_sum) / SUM(samples) AS rss, MAX(rss_max) AS rssMax,
                  SUM(gc_sum) * 1.0 / SUM(samples) AS gcMs, MAX(players_max) AS players,
                  SUM(chunks_sum) / SUM(samples) AS chunks, SUM(entities_sum) / SUM(samples) AS entities
                FROM perf_minute WHERE minute BETWEEN ? AND ?
                GROUP BY minute / ? ORDER BY minute""")) {
            q.setInt(1, step);
            q.setInt(2, step);
            q.setLong(3, from / MINUTE);
            q.setLong(4, to / MINUTE);
            q.setInt(5, step);
            try (ResultSet rs = q.executeQuery()) {
                ResultSetMetaData meta = rs.getMetaData();
                while (rs.next()) {
                    JsonObject row = new JsonObject();
                    for (int i = 1; i <= meta.getColumnCount(); i++) row.add(meta.getColumnLabel(i), value(rs, i));
                    rows.add(row);
                }
            }
        }
        JsonObject result = new JsonObject();
        result.addProperty("step", step);
        result.add("rows", rows);
        Long since = single("SELECT MIN(minute) FROM perf_minute");
        if (since == null) result.add("since", JsonNull.INSTANCE);
        else result.addProperty("since", since * MINUTE);
        return result;
    }

    /** A column as JSON the way node:sqlite gives it: whole numbers stay whole. */
    private static JsonElement value(ResultSet rs, int i) throws SQLException {
        Object v = rs.getObject(i);
        if (v == null) return JsonNull.INSTANCE;
        if (v instanceof Number n) return new com.google.gson.JsonPrimitive(n);
        return new com.google.gson.JsonPrimitive(v.toString());
    }

    /** Whether the server was running, paused or off: [first minute, seconds running, seconds paused] per bucket. */
    synchronized JsonObject uptime(long from, long to, int step) throws SQLException {
        flush();
        JsonArray rows = new JsonArray();
        try (PreparedStatement q = db.prepareStatement("""
                SELECT (minute / ?) * ? AS minute, SUM(running), SUM(paused)
                FROM uptime_minute WHERE minute BETWEEN ? AND ? GROUP BY minute / ? ORDER BY minute""")) {
            q.setInt(1, step);
            q.setInt(2, step);
            q.setLong(3, from / MINUTE);
            q.setLong(4, to / MINUTE);
            q.setInt(5, step);
            try (ResultSet rs = q.executeQuery()) {
                while (rs.next()) {
                    JsonArray row = new JsonArray();
                    row.add(rs.getLong(1));
                    row.add(rs.getLong(2));
                    row.add(rs.getLong(3));
                    rows.add(row);
                }
            }
        }
        JsonObject result = new JsonObject();
        result.addProperty("step", step);
        result.add("rows", rows);
        Long since = single("SELECT MIN(minute) FROM uptime_minute");
        if (since == null) result.add("since", JsonNull.INSTANCE);
        else result.addProperty("since", since * MINUTE);
        return result;
    }

    synchronized void prune(long now) throws SQLException {
        try (PreparedStatement a = db.prepareStatement("DELETE FROM activity WHERE at < ?");
            PreparedStatement p = db.prepareStatement("DELETE FROM perf_minute WHERE minute < ?")) {
            a.setLong(1, now - KEEP_ACTIVITY_MS);
            a.executeUpdate();
            p.setLong(1, (now - KEEP_PERF_MS) / MINUTE);
            p.executeUpdate();
        }
    }

    /** A consistent copy of the whole file, for the mirror. */
    synchronized void copyTo(Path file) throws SQLException {
        flush();
        try (PreparedStatement q = db.prepareStatement("VACUUM INTO ?")) {
            q.setString(1, file.toAbsolutePath().toString());
            q.execute();
        }
    }

    @Override
    public synchronized void close() throws SQLException {
        try {
            flush();
        } finally {
            db.close();
        }
    }
}
