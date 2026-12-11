package dev.chickensplash.livestats.site;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;

/**
 * The chat's memory ({@code chat.db}): every line the mod sends (what players said, in game or
 * from the site, and the server's own lines such as deaths), and the site's sign-ins. Lines are
 * kept for good; sign-ins end after {@link #SESSION_MS}. A sign-in is a random token in the
 * browser's cookie; only its hash is kept. The same file the Node relay kept.
 */
final class ChatLog implements AutoCloseable {
    static final long SESSION_MS = 180L * 86_400_000;
    /** How many lines every browser gets up front. */
    private static final int RECENT = 100;
    private static final Set<String> KINDS = Set.of("chat", "web", "game");
    private static final SecureRandom RANDOM = new SecureRandom();

    record Session(String uuid, String name) {}

    private final Connection db;

    ChatLog(Path file) throws SQLException {
        db = DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath());
        try (Statement s = db.createStatement()) {
            s.execute("PRAGMA journal_mode = WAL");
            s.execute("PRAGMA synchronous = NORMAL");
            s.execute("PRAGMA temp_store = MEMORY");
            // kind is chat (said in game), web (said on the site) or game (the server's own, as styled runs).
            s.execute("""
                CREATE TABLE IF NOT EXISTS messages (
                  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, uuid TEXT, name TEXT, text TEXT, runs TEXT
                )""");
            s.execute("""
                CREATE TABLE IF NOT EXISTS sessions (
                  hash TEXT PRIMARY KEY, uuid TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER NOT NULL
                )""");
            s.execute("CREATE INDEX IF NOT EXISTS sessions_uuid ON sessions (uuid)");
        }
    }

    /** A line as the mod sent it, or null if it isn't one. */
    static JsonObject line(JsonObject data) {
        String kind = string(data, "kind");
        if (kind == null || !KINDS.contains(kind)) return null;
        JsonObject line = new JsonObject();
        line.addProperty("kind", kind);
        if (kind.equals("game")) {
            JsonElement runs = data.get("runs");
            if (runs == null || !runs.isJsonArray()) return null;
            line.add("runs", runs);
            return line;
        }
        String uuid = string(data, "uuid");
        String name = string(data, "name");
        String text = string(data, "text");
        if (uuid == null || name == null || text == null) return null;
        line.addProperty("uuid", uuid);
        line.addProperty("name", name);
        line.addProperty("text", text);
        return line;
    }

    static String string(JsonObject json, String key) {
        JsonElement value = json.get(key);
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString() ? value.getAsString() : null;
    }

    /** Keeps a line from the mod, and gives it back with its id and time. */
    synchronized JsonObject add(JsonObject line, long at) throws SQLException {
        try (PreparedStatement q = db.prepareStatement(
            "INSERT INTO messages (at, kind, uuid, name, text, runs) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")) {
            q.setLong(1, at);
            q.setString(2, line.get("kind").getAsString());
            q.setString(3, string(line, "uuid"));
            q.setString(4, string(line, "name"));
            q.setString(5, string(line, "text"));
            q.setString(6, line.has("runs") ? line.get("runs").toString() : null);
            try (ResultSet rs = q.executeQuery()) {
                rs.next();
                JsonObject row = new JsonObject();
                row.addProperty("id", rs.getLong(1));
                row.addProperty("at", at);
                line.entrySet().forEach(e -> row.add(e.getKey(), e.getValue()));
                return row;
            }
        }
    }

    /** The latest lines, oldest first. */
    JsonArray recent() throws SQLException {
        return older(Long.MAX_VALUE, RECENT);
    }

    /** Lines before the one with this id, oldest first. */
    synchronized JsonArray older(long before, int limit) throws SQLException {
        List<JsonObject> rows = new ArrayList<>();
        try (PreparedStatement q = db.prepareStatement("SELECT id, at, kind, uuid, name, text, runs FROM messages WHERE id < ? ORDER BY id DESC LIMIT ?")) {
            q.setLong(1, before);
            q.setInt(2, limit);
            try (ResultSet rs = q.executeQuery()) {
                while (rs.next()) {
                    JsonObject row = new JsonObject();
                    row.addProperty("id", rs.getLong(1));
                    row.addProperty("at", rs.getLong(2));
                    String kind = rs.getString(3);
                    row.addProperty("kind", kind);
                    if (kind.equals("game")) {
                        row.add("runs", JsonParser.parseString(rs.getString(7)));
                    } else {
                        row.addProperty("uuid", rs.getString(4));
                        row.addProperty("name", rs.getString(5));
                        row.addProperty("text", rs.getString(6));
                    }
                    rows.add(row);
                }
            }
        }
        JsonArray result = new JsonArray();
        for (int i = rows.size() - 1; i >= 0; i--) result.add(rows.get(i));
        return result;
    }

    private static String hash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** A new sign-in: the token for the cookie. */
    synchronized String signIn(String uuid, String name) throws SQLException {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        long now = System.currentTimeMillis();
        try (PreparedStatement q = db.prepareStatement("INSERT INTO sessions (hash, uuid, name, created, used) VALUES (?, ?, ?, ?, ?)")) {
            q.setString(1, hash(token));
            q.setString(2, uuid);
            q.setString(3, name);
            q.setLong(4, now);
            q.setLong(5, now);
            q.executeUpdate();
        }
        return token;
    }

    /** Who a cookie's token belongs to, if it's still good. */
    synchronized Session session(String token) throws SQLException {
        if (token == null) return null;
        String key = hash(token);
        long now = System.currentTimeMillis();
        try (PreparedStatement q = db.prepareStatement("SELECT uuid, name FROM sessions WHERE hash = ? AND created > ?")) {
            q.setString(1, key);
            q.setLong(2, now - SESSION_MS);
            try (ResultSet rs = q.executeQuery()) {
                if (!rs.next()) return null;
                Session found = new Session(rs.getString(1), rs.getString(2));
                try (PreparedStatement use = db.prepareStatement("UPDATE sessions SET used = ? WHERE hash = ?")) {
                    use.setLong(1, now);
                    use.setString(2, key);
                    use.executeUpdate();
                }
                return found;
            }
        }
    }

    synchronized void signOut(String token) throws SQLException {
        try (PreparedStatement q = db.prepareStatement("DELETE FROM sessions WHERE hash = ?")) {
            q.setString(1, hash(token));
            q.executeUpdate();
        }
    }

    /** Everywhere: /web signout in game, or no longer allowed on the server. */
    synchronized void signOutEverywhere(String uuid) throws SQLException {
        try (PreparedStatement q = db.prepareStatement("DELETE FROM sessions WHERE uuid = ?")) {
            q.setString(1, uuid);
            q.executeUpdate();
        }
    }

    /** Forgets sign-ins past their time. The chat itself is never pruned. */
    synchronized void prune() throws SQLException {
        try (PreparedStatement q = db.prepareStatement("DELETE FROM sessions WHERE created < ?")) {
            q.setLong(1, System.currentTimeMillis() - SESSION_MS);
            q.executeUpdate();
        }
    }

    /** A consistent copy for the mirror, without anyone's sign-ins. */
    synchronized void copyTo(Path file) throws SQLException {
        try (PreparedStatement q = db.prepareStatement("VACUUM INTO ?")) {
            q.setString(1, file.toAbsolutePath().toString());
            q.execute();
        }
        try (Connection copy = DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath());
            Statement s = copy.createStatement()) {
            s.execute("DELETE FROM sessions");
            s.execute("VACUUM");
        }
    }

    @Override
    public synchronized void close() throws SQLException {
        db.close();
    }
}
