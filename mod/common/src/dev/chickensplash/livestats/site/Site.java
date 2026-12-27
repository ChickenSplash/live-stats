package dev.chickensplash.livestats.site;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.SQLException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The whole website, from inside the Minecraft server: the app itself, every player's statistics
 * as one Server-Sent Events stream, the history behind the graphs and the activity feed (SQLite,
 * {@link History}), the chat both ways ({@link ChatLog}), the game's names and icons
 * ({@link Assets}), the map if BlueMap is there ({@link MapRoute}), and the site's settings.
 *
 * It follows the mod's own event stream ({@link Game#listen}) exactly as the Node relay that came
 * before it followed the mod over HTTP, so the page sees the same events it always did:
 *
 * <pre>
 *   GET  /live/events        snapshot, then join, leave, update, inventory, mobs, activity, perf, chat, offline
 *   GET  /api/history        ?type=&key=&from=&to= → hourly gains per player
 *   GET  /api/activity       ?before=&limit=&player= → older feed rows
 *   GET  /api/perf           ?from=&to=&step= → how the server coped, in buckets of step minutes
 *   GET  /api/uptime         ?from=&to=&step= → seconds running and paused, in buckets
 *   GET  /api/site           the settings, and whether there's a map and whether this is the mirror
 *   GET  /api/mods           { minecraft, mods, datapacks } the server runs (icons at /data/mods/&lt;id&gt;.png
 *                            and /data/datapacks/&lt;key&gt;.png)
 *   GET  /api/chat           ?before=&limit= → older chat lines
 *   GET  /api/chat/me        who this browser is signed in as, whether it can write, whether they're an operator
 *   POST /api/chat/link      { code } from /web's link → signs this browser in
 *   POST /api/chat/send      { text } → said in game as the signed-in player
 *   POST /api/chat/signout   forgets this browser's sign-in
 *   POST /api/chat/settings  { name, tagline, ... } → changes the settings (operators only)
 *   GET  /api/mirror         the state and both databases as a zip, for the mirror (needs the secret)
 *   GET  /api/mirror/data    the names, icons, skins and sounds as a zip, for the mirror (needs the secret)
 *   GET  /data/...           names, icons, skins and sounds
 *   GET  /map/...            BlueMap
 *   GET  /healthz
 * </pre>
 *
 * Without a game it is the mirror ({@link Mirror}): the same site, read-only, from a copy.
 */
public final class Site {
    public static final Logger LOG = LoggerFactory.getLogger("live-stats");
    /** Ends a stream from {@link Game#listen}; compared by identity. */
    @SuppressWarnings("StringOperationCanBeSimplified")
    public static final String END = new String("end");

    private static final int MAX_LISTENERS = 200;
    /** A browser this many events behind is cut off rather than buffered for. */
    private static final int LISTENER_QUEUE = 2048;
    private static final int KEEP_ALIVE_SECONDS = 15;
    private static final byte[] KEEP_ALIVE = ": keep-alive\n\n".getBytes(StandardCharsets.UTF_8);
    /** The mod sends perf every second, so this long without an event means it has gone. */
    private static final int STALL_SECONDS = 45;
    private static final long FLUSH_MS = 10_000;
    /** Back after longer than this, what was gained meanwhile is marked as a catch-up. */
    private static final long GAP_MS = 120_000;
    private static final long DAY_MS = 86_400_000;
    /** How many of the latest perf samples (one a second) every browser gets up front. */
    private static final int PERF_RECENT = 120;
    private static final Set<Integer> PERF_STEPS = Set.of(1, 5, 15, 60, 360, 1440);
    /** The game's own limit for a chat message. */
    private static final int CHAT_LENGTH = 256;
    private static final Pattern ID = Pattern.compile("^[a-z0-9_.-]+:[a-z0-9_./-]+$");
    private static final Pattern UUID = Pattern.compile("^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$");

    private final Game game;
    private final String secret;
    private final Web web;
    private final MapRoute map;
    /** The folder of names, icons, skins and sounds served at /data/. */
    private volatile Path data;
    private volatile Settings settings;
    private volatile History history;
    private volatile ChatLog chat;

    // The state, all guarded by this.
    /** uuid → { uuid, name, online, seen, stats, inventory } */
    private Map<String, JsonObject> players = new LinkedHashMap<>();
    /** id → a named mob, as the mod sends it. */
    private Map<String, JsonObject> mobs = new LinkedHashMap<>();
    /** The mods the server runs, as the mod listed them at start (or the copy had them). */
    private JsonArray mods = new JsonArray();
    /** The Minecraft version the server runs; empty until the mod says (or in an older mirror copy). */
    private String minecraft = "";
    /** The server's data packs, as the mod last listed them (or the copy had them). */
    private JsonArray datapacks = new JsonArray();
    private boolean online;
    /** When the mod was last heard from, in milliseconds since 1970. */
    private long updated;
    private final Deque<JsonObject> perf = new ArrayDeque<>();
    private final Set<BlockingQueue<String>> listeners = new HashSet<>();

    private final Http.Limiter apiLimit = new Http.Limiter(5, 20);
    /** Messages a player may send from the site: five in a burst, then one every 1.5 seconds. */
    private final Http.Limiter chatLimit = new Http.Limiter(1 / 1.5, 5);
    private final ScheduledExecutorService timers =
        Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("live-stats-site").factory());
    private HttpServer server;
    private Thread follower;
    private volatile boolean stopped;

    /**
     * game is null for the mirror. store holds history.db and chat.db; data is served at /data/;
     * secret guards /api/mirror (null: no mirror can follow); map is null without BlueMap.
     */
    public Site(Game game, Path store, Path data, Settings settings, String secret, MapRoute map) throws SQLException, IOException {
        this.game = game;
        this.data = data;
        this.settings = settings;
        this.secret = secret == null || secret.isBlank() ? null : secret;
        this.map = map;
        this.web = new Web();
        Files.createDirectories(store);
        history = new History(store.resolve("history.db"));
        chat = new ChatLog(store.resolve("chat.db"));
    }

    /** For the mod: the site's settings file. */
    public static Settings settings(Path file) {
        return new Settings(file);
    }

    /** For the mod: the game version and mods the server runs, listed once at start. */
    public synchronized void mods(String minecraft, JsonArray list) {
        this.minecraft = minecraft;
        mods = list.deepCopy();
    }

    /** For the mod: the server's data packs, listed at start and after each reload. */
    public synchronized void datapacks(JsonArray list) {
        datapacks = list.deepCopy();
    }

    public void start(int port) throws IOException {
        server = HttpServer.create(new InetSocketAddress(port), 0);
        server.createContext("/", this::handle);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.start();
        timers.scheduleWithFixedDelay(this::flush, FLUSH_MS, FLUSH_MS, TimeUnit.MILLISECONDS);
        if (game != null) {
            timers.scheduleWithFixedDelay(this::prune, 0, DAY_MS, TimeUnit.MILLISECONDS);
            follower = Thread.ofPlatform().daemon().name("live-stats-follow").start(this::follow);
        }
        LOG.info("Website on port {}{}", port, game == null ? " (mirror, read-only)" : "");
    }

    public void stop() {
        stopped = true;
        if (follower != null) follower.interrupt();
        timers.shutdownNow();
        if (server != null) server.stop(0);
        synchronized (this) {
            listeners.forEach(Site::close);
            listeners.clear();
        }
        try {
            history.close();
            chat.close();
        } catch (SQLException e) {
            LOG.warn("Closing the site's databases: {}", e.toString());
        }
    }

    // ---- Following the game ----

    private static String event(String name, JsonElement data) {
        return "event: " + name + "\ndata: " + data + "\n\n";
    }

    /** Follows the mod's events until the site stops, going offline whenever they stop coming. */
    private void follow() {
        boolean retried = false;
        while (!stopped) {
            BlockingQueue<String> queue = game.listen();
            boolean got = false;
            String reason = "the server isn't answering";
            if (queue != null) {
                try {
                    while (!stopped) {
                        String raw = queue.poll(STALL_SECONDS, TimeUnit.SECONDS);
                        if (raw == null) {
                            reason = "no events for " + STALL_SECONDS + " seconds";
                            break;
                        }
                        if (raw == END) {
                            reason = "the stream ended";
                            break;
                        }
                        got = true;
                        retried = false;
                        parse(raw);
                    }
                } catch (InterruptedException e) {
                    return;
                }
            }
            if (stopped) return;
            // A stream that was working gets one quick retry before the server counts as down.
            if (online && !retried) {
                retried = true;
                continue;
            }
            if (got || online) wentOffline(reason);
            try {
                Thread.sleep(queue == null ? 5000 : 1000);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    private void parse(String raw) {
        String name = null;
        String json = null;
        for (String line : raw.split("\n")) {
            if (line.startsWith("event: ")) name = line.substring(7);
            else if (line.startsWith("data: ")) json = line.substring(6);
        }
        if (name == null || json == null) return;
        try {
            apply(name, JsonParser.parseString(json).getAsJsonObject());
        } catch (RuntimeException | SQLException e) {
            LOG.warn("Could not take a {} event: {}", name, e.toString());
        }
    }

    private synchronized void broadcast(String text) {
        for (Iterator<BlockingQueue<String>> it = listeners.iterator(); it.hasNext(); ) {
            BlockingQueue<String> queue = it.next();
            if (!queue.offer(text)) {
                close(queue);
                it.remove();
            }
        }
    }

    /** Ends every open stream (the mirror, once the mod is back); returns how many there were. */
    synchronized int endStreams() {
        int n = listeners.size();
        listeners.forEach(Site::close);
        return n;
    }

    private static void close(BlockingQueue<String> queue) {
        queue.clear();
        queue.offer(END);
    }

    private static JsonObject group(JsonObject parent, String key) {
        JsonElement group = parent.get(key);
        if (group != null && group.isJsonObject()) return group.getAsJsonObject();
        JsonObject made = new JsonObject();
        parent.add(key, made);
        return made;
    }

    private static long count(JsonObject stats, String type, String key) {
        JsonElement counts = stats == null ? null : stats.get(type);
        if (counts == null || !counts.isJsonObject()) return 0;
        JsonElement n = counts.getAsJsonObject().get(key);
        return n == null ? 0 : n.getAsLong();
    }

    private record Recorded(List<History.Row> rows, boolean gained) {}

    /**
     * Records how far a player's numbers have moved past what was known of them, and returns the
     * feed rows that makes. Only live updates reach the feed: after a gap nobody saw the order.
     */
    private Recorded record(JsonObject known, JsonObject stats, long at, boolean live) {
        Map<Long, History.Row> rows = new LinkedHashMap<>();
        boolean gained = false;
        String uuid = known.get("uuid").getAsString();
        String name = ChatLog.string(known, "name");
        JsonObject had = known.has("stats") ? known.getAsJsonObject("stats") : null;
        for (Map.Entry<String, JsonElement> type : stats.entrySet()) {
            if (!type.getValue().isJsonObject()) continue;
            for (Map.Entry<String, JsonElement> entry : type.getValue().getAsJsonObject().entrySet()) {
                long more = entry.getValue().getAsLong() - count(had, type.getKey(), entry.getKey());
                if (more <= 0) continue;
                gained = true;
                history.gain(uuid, type.getKey(), entry.getKey(), more, at);
                if (live && History.inFeed(type.getKey(), entry.getKey())) {
                    History.Row row = history.note(uuid, name, type.getKey(), entry.getKey(), more, at);
                    rows.put(row.id, row);
                }
            }
        }
        return new Recorded(new ArrayList<>(rows.values()), gained);
    }

    /** One event from the mod: fold it into the state and pass it on. */
    private synchronized void apply(String name, JsonObject data) throws SQLException {
        long at = System.currentTimeMillis();
        long gap = at - updated;
        updated = at;
        switch (name) {
            case "perf" -> {
                JsonObject sample = data.deepCopy();
                sample.addProperty("at", at);
                sample.addProperty("paused", History.pausedNow(data));
                history.perf(sample);
                perf.addLast(sample);
                while (perf.size() > PERF_RECENT) perf.removeFirst();
                broadcast(event("perf", sample));
                return;
            }
            case "chat" -> {
                JsonObject line = ChatLog.line(data);
                if (line != null) broadcast(event("chat", chat.add(line, at)));
                return;
            }
            case "signout" -> {
                String uuid = ChatLog.string(data, "uuid");
                if (uuid != null) chat.signOutEverywhere(uuid);
                return;
            }
            case "snapshot" -> {
                // The mod knows every player, so its snapshot replaces whatever was here. With
                // nothing known before, it's the starting point rather than a gain.
                boolean gained = false;
                Map<String, JsonObject> next = new LinkedHashMap<>();
                for (JsonElement element : data.getAsJsonArray("players")) {
                    JsonObject player = element.getAsJsonObject();
                    String uuid = player.get("uuid").getAsString();
                    history.named(uuid, ChatLog.string(player, "name"));
                    if (!players.isEmpty()) {
                        JsonObject known = players.getOrDefault(uuid, player);
                        gained = record(known, player.getAsJsonObject("stats"), at, false).gained() || gained;
                    }
                    next.put(uuid, player);
                }
                if (gained && gap > GAP_MS) history.caughtUp(at);
                players = next;
                if (data.has("mobs")) {
                    Map<String, JsonObject> nextMobs = new LinkedHashMap<>();
                    for (JsonElement mob : data.getAsJsonArray("mobs")) nextMobs.put(mob.getAsJsonObject().get("id").getAsString(), mob.getAsJsonObject());
                    mobs = nextMobs;
                }
                online = true;
                broadcast(snapshot());
                return;
            }
            default -> {}
        }
        List<History.Row> rows = new ArrayList<>();
        switch (name) {
            case "join" -> {
                String uuid = data.get("uuid").getAsString();
                history.named(uuid, ChatLog.string(data, "name"));
                record(players.getOrDefault(uuid, data), data.getAsJsonObject("stats"), at, false);
                players.put(uuid, data);
                rows.add(history.note(uuid, ChatLog.string(data, "name"), "join", "", 1, at));
            }
            case "leave" -> {
                JsonObject player = players.get(ChatLog.string(data, "uuid"));
                if (player == null) return;
                player.addProperty("online", false);
                player.add("seen", data.get("seen"));
                rows.add(history.note(player.get("uuid").getAsString(), ChatLog.string(player, "name"), "leave", "", 1, at));
            }
            case "inventory" -> {
                // Only what changed: the whole inventory comes with join and the snapshot.
                JsonObject player = players.get(ChatLog.string(data, "uuid"));
                if (player == null) return;
                player.add("inventory", mergeInventory(player.getAsJsonObject("inventory"), data.getAsJsonObject("inventory")));
            }
            case "mobs" -> {
                for (Map.Entry<String, JsonElement> e : data.getAsJsonObject("mobs").entrySet()) {
                    mobs.put(e.getKey(), mergeMob(mobs.get(e.getKey()), e.getValue().getAsJsonObject()));
                }
            }
            case "update" -> {
                for (Map.Entry<String, JsonElement> e : data.getAsJsonObject("players").entrySet()) {
                    JsonObject player = players.get(e.getKey());
                    if (player == null) continue;
                    JsonObject changes = e.getValue().getAsJsonObject();
                    rows.addAll(record(player, changes, at, true).rows());
                    JsonObject stats = group(player, "stats");
                    for (Map.Entry<String, JsonElement> type : changes.entrySet()) {
                        JsonObject counts = group(stats, type.getKey());
                        type.getValue().getAsJsonObject().entrySet().forEach(c -> counts.add(c.getKey(), c.getValue()));
                    }
                }
            }
            default -> {
                return;
            }
        }
        StringBuilder out = new StringBuilder(event(name, data));
        for (History.Row row : rows) out.append(event("activity", row.json()));
        broadcast(out.toString());
    }

    /** A mob with changes folded in: fields replaced (null removes one), statistics merged. */
    private static JsonObject mergeMob(JsonObject mob, JsonObject changes) {
        JsonObject next = mob == null ? new JsonObject() : mob;
        for (Map.Entry<String, JsonElement> e : changes.entrySet()) {
            if (e.getKey().equals("stats")) continue;
            if (e.getValue().isJsonNull()) next.remove(e.getKey());
            else next.add(e.getKey(), e.getValue());
        }
        JsonObject stats = group(next, "stats");
        if (changes.has("stats") && changes.get("stats").isJsonObject()) {
            for (Map.Entry<String, JsonElement> type : changes.getAsJsonObject("stats").entrySet()) {
                JsonObject counts = group(stats, type.getKey());
                type.getValue().getAsJsonObject().entrySet().forEach(c -> counts.add(c.getKey(), c.getValue()));
            }
        }
        return next;
    }

    /** An inventory with changes folded in: slots set to null were emptied. */
    private static JsonObject mergeInventory(JsonObject inventory, JsonObject changes) {
        JsonObject next = inventory == null ? new JsonObject() : inventory.deepCopy();
        JsonObject slots = group(next, "slots");
        for (Map.Entry<String, JsonElement> e : changes.entrySet()) {
            if (!e.getKey().equals("slots")) next.add(e.getKey(), e.getValue());
        }
        if (changes.has("slots")) {
            for (Map.Entry<String, JsonElement> e : changes.getAsJsonObject("slots").entrySet()) {
                if (e.getValue().isJsonNull()) slots.remove(e.getKey());
                else slots.add(e.getKey(), e.getValue());
            }
        }
        return next;
    }

    private synchronized void wentOffline(String reason) {
        if (!online) return;
        LOG.info("Lost the game's events ({}), showing everyone offline", reason);
        online = false;
        perf.clear();
        for (JsonObject player : players.values()) {
            if (player.has("online") && player.get("online").getAsBoolean()) {
                player.addProperty("online", false);
                player.addProperty("seen", updated);
            }
        }
        for (JsonObject mob : mobs.values()) {
            if (mob.has("loaded") && mob.get("loaded").getAsBoolean()) {
                mob.addProperty("loaded", false);
                mob.addProperty("seen", updated);
            }
        }
        JsonObject offline = new JsonObject();
        offline.addProperty("updated", updated);
        broadcast(event("offline", offline));
    }

    private synchronized String snapshot() {
        JsonObject s = new JsonObject();
        s.addProperty("online", online);
        s.addProperty("updated", updated);
        JsonArray list = new JsonArray();
        players.values().forEach(list::add);
        s.add("players", list);
        JsonArray mobList = new JsonArray();
        mobs.values().forEach(mobList::add);
        s.add("mobs", mobList);
        s.add("activity", history.recent());
        JsonArray samples = new JsonArray();
        perf.forEach(samples::add);
        s.add("perf", samples);
        try {
            s.add("chat", chat.recent());
        } catch (SQLException e) {
            s.add("chat", new JsonArray());
        }
        return event("snapshot", s);
    }

    /** The state as the mirror keeps it: everyone, as of now. */
    synchronized JsonObject state() {
        JsonObject s = new JsonObject();
        s.addProperty("updated", updated);
        JsonArray list = new JsonArray();
        players.values().forEach(list::add);
        s.add("players", list);
        JsonArray mobList = new JsonArray();
        mobs.values().forEach(mobList::add);
        s.add("mobs", mobList);
        s.add("settings", settings.values());
        s.addProperty("map", map != null && map.available());
        s.addProperty("minecraft", minecraft);
        s.add("mods", mods.deepCopy());
        s.add("datapacks", datapacks.deepCopy());
        return s;
    }

    /**
     * For the mirror: everything from a copy the mod made (see {@link Backup}), everyone offline.
     * Open pages get the new snapshot straight away.
     */
    void load(JsonObject state, Path store, Path data) throws SQLException {
        History nextHistory = new History(store.resolve("history.db"));
        ChatLog nextChat = new ChatLog(store.resolve("chat.db"));
        History oldHistory;
        ChatLog oldChat;
        synchronized (this) {
            oldHistory = history;
            oldChat = chat;
            history = nextHistory;
            chat = nextChat;
            if (data != null) this.data = data;
            if (state.has("settings")) settings = new Settings(state.getAsJsonObject("settings"));
            updated = state.has("updated") ? state.get("updated").getAsLong() : 0;
            Map<String, JsonObject> next = new LinkedHashMap<>();
            for (JsonElement e : state.getAsJsonArray("players")) {
                JsonObject player = e.getAsJsonObject();
                if (player.has("online") && player.get("online").getAsBoolean()) {
                    player.addProperty("online", false);
                    player.addProperty("seen", updated);
                }
                next.put(player.get("uuid").getAsString(), player);
            }
            players = next;
            Map<String, JsonObject> nextMobs = new LinkedHashMap<>();
            if (state.has("mobs")) {
                for (JsonElement e : state.getAsJsonArray("mobs")) {
                    JsonObject mob = e.getAsJsonObject();
                    if (mob.has("loaded") && mob.get("loaded").getAsBoolean()) {
                        mob.addProperty("loaded", false);
                        mob.addProperty("seen", updated);
                    }
                    nextMobs.put(mob.get("id").getAsString(), mob);
                }
            }
            mobs = nextMobs;
            mirroredMap = state.has("map") && state.get("map").getAsBoolean();
            minecraft = state.has("minecraft") ? state.get("minecraft").getAsString() : "";
            mods = state.has("mods") && state.get("mods").isJsonArray() ? state.getAsJsonArray("mods") : new JsonArray();
            datapacks = state.has("datapacks") && state.get("datapacks").isJsonArray() ? state.getAsJsonArray("datapacks") : new JsonArray();
            online = false;
            broadcast(snapshot());
        }
        try {
            oldHistory.close();
            oldChat.close();
        } catch (SQLException e) {
            LOG.warn("Closing the old copy: {}", e.toString());
        }
    }

    /** Whether the mod the mirror copies has a map: the mirror serves what was synced of it. */
    private boolean mirroredMap;

    private void flush() {
        try {
            history.flush();
        } catch (SQLException | RuntimeException e) {
            LOG.warn("Could not write history: {}", e.toString());
        }
    }

    private void prune() {
        try {
            history.prune(System.currentTimeMillis());
            chat.prune();
        } catch (SQLException | RuntimeException e) {
            LOG.warn("Could not prune history: {}", e.toString());
        }
    }

    // ---- HTTP ----

    private void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            String path = exchange.getRequestURI().getPath();
            if (path.contains("..") || path.contains("\\") || path.contains("\0")) {
                Http.status(exchange, 400);
                return;
            }
            if (path.equals("/live/events")) {
                events(exchange);
            } else if (path.startsWith("/api/")) {
                Http.secure(exchange, Http.APP_POLICY);
                if (!apiLimit.allow(Http.visitor(exchange))) {
                    Http.error(exchange, 429, "Too many requests");
                    return;
                }
                api(exchange, path.substring(5));
            } else if (path.startsWith("/map/")) {
                // BlueMap; /map without the slash is the app's page that frames it.
                Http.secure(exchange, Http.MAP_POLICY);
                if (map != null && (game != null || mirroredMap)) map.handle(exchange, path.substring(5));
                else Http.status(exchange, 404);
            } else if (path.startsWith("/data/")) {
                Http.secure(exchange, Http.APP_POLICY);
                // JSON here (assets.json and the like) is read by a fixed name and changes after a game update
                // or a new icon export, so browsers check it each time (a 304 when unchanged). Icons carry a ?v= of their own.
                web.file(exchange, data, path.substring(6), path.endsWith(".json") ? "no-cache" : "public, max-age=3600");
            } else if (path.equals("/healthz")) {
                Http.send(exchange, 200, "text/plain", "ok\n".getBytes(StandardCharsets.UTF_8), false);
            } else {
                Http.secure(exchange, Http.APP_POLICY);
                web.app(exchange, path, settings.values());
            }
        } catch (IOException e) {
            // The browser went away.
        } catch (RuntimeException | SQLException e) {
            LOG.warn("Request for {} failed", exchange.getRequestURI(), e);
            try {
                Http.error(exchange, 500, "Something went wrong. Try again.");
            } catch (IOException | RuntimeException ignored) {
                // Already answering.
            }
        }
    }

    private void events(HttpExchange exchange) throws IOException {
        if (!exchange.getRequestMethod().equals("GET")) {
            Http.status(exchange, 405);
            return;
        }
        BlockingQueue<String> queue = new ArrayBlockingQueue<>(LISTENER_QUEUE);
        synchronized (this) {
            if (stopped || listeners.size() >= MAX_LISTENERS) {
                Http.status(exchange, 503);
                return;
            }
            queue.add(snapshot());
            listeners.add(queue);
        }
        try {
            Http.secure(exchange, Http.APP_POLICY);
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.getResponseHeaders().set("Cache-Control", "no-store");
            // Tells nginx to pass each event on as it arrives.
            exchange.getResponseHeaders().set("X-Accel-Buffering", "no");
            exchange.sendResponseHeaders(200, 0);
            OutputStream out = exchange.getResponseBody();
            while (true) {
                String event = queue.poll(KEEP_ALIVE_SECONDS, TimeUnit.SECONDS);
                if (event == END) break;
                out.write(event == null ? KEEP_ALIVE : event.getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } finally {
            synchronized (this) {
                listeners.remove(queue);
            }
        }
    }

    private void api(HttpExchange exchange, String path) throws IOException, SQLException {
        if (path.equals("chat") || path.startsWith("chat/")) {
            chatRequest(exchange, path);
            return;
        }
        if (path.equals("mirror") || path.equals("mirror/data")) {
            mirrorRequest(exchange, path.equals("mirror/data"));
            return;
        }
        String method = exchange.getRequestMethod();
        if (!method.equals("GET") && !method.equals("HEAD")) {
            Http.status(exchange, 405);
            return;
        }
        Map<String, String> q = Http.query(exchange);
        long now = System.currentTimeMillis();
        switch (path) {
            case "site" -> Http.json(exchange, 200, site());
            case "mods" -> {
                JsonObject result = new JsonObject();
                synchronized (this) {
                    result.addProperty("minecraft", minecraft);
                    result.add("mods", mods.deepCopy());
                    result.add("datapacks", datapacks.deepCopy());
                }
                Http.json(exchange, 200, result);
            }
            case "history" -> {
                String type = q.getOrDefault("type", "");
                String key = q.get("key");
                double to = Http.number(q, "to", now);
                double from = Http.number(q, "from", to - 30 * DAY_MS);
                boolean sound = ID.matcher(type).matches() && (key == null || ID.matcher(key).matches()) && from >= 0 && to >= from;
                if (!sound) Http.error(exchange, 400, "type, and optionally key, from and to (milliseconds)");
                else Http.json(exchange, 200, history.gains(type, key, (long) from, (long) to));
            }
            case "activity" -> {
                double before = Http.number(q, "before", Long.MAX_VALUE);
                double limit = Math.min(Http.number(q, "limit", 50), 200);
                String player = q.get("player");
                boolean sound = before > 0 && limit > 0 && (player == null || UUID.matcher(player).matches());
                if (!sound) {
                    Http.error(exchange, 400, "optionally before (a row id), limit and player (a uuid)");
                    return;
                }
                JsonObject result = new JsonObject();
                result.add("rows", history.activity((long) Math.min(before, Long.MAX_VALUE), (int) limit, player));
                Http.json(exchange, 200, result);
            }
            case "perf", "uptime" -> {
                boolean isPerf = path.equals("perf");
                double to = Http.number(q, "to", now);
                double from = Http.number(q, "from", to - DAY_MS);
                double step = Http.number(q, "step", isPerf ? 15 : 60);
                int most = isPerf ? 2000 : 20_000;
                boolean sound = from >= 0 && to >= from && step == Math.floor(step) && PERF_STEPS.contains((int) step)
                    && (to - from) / 60_000 / step <= most;
                if (!sound) {
                    Http.error(exchange, 400, "from and to (milliseconds), step (minutes: 1, 5, 15, 60, 360, 1440), at most " + most + " buckets");
                    return;
                }
                Http.json(exchange, 200, isPerf ? history.perfRange((long) from, (long) to, (int) step) : history.uptime((long) from, (long) to, (int) step));
            }
            default -> Http.status(exchange, 404);
        }
    }

    private JsonObject site() {
        JsonObject site = settings.values();
        site.addProperty("map", map != null && (game != null ? map.available() : mirroredMap));
        site.addProperty("mirror", game == null);
        return site;
    }

    /** The chat's own requests. Answers in JSON, an error as { error } in words for the page to show. */
    private void chatRequest(HttpExchange exchange, String path) throws IOException, SQLException {
        String token = Http.chatCookie(exchange);
        String method = exchange.getRequestMethod();
        if (method.equals("GET")) {
            Map<String, String> q = Http.query(exchange);
            if (path.equals("chat")) {
                double before = Http.number(q, "before", Long.MAX_VALUE);
                double limit = Math.min(Http.number(q, "limit", 100), 200);
                if (!(before > 0 && limit > 0)) {
                    Http.error(exchange, 400, "optionally before (a line id) and limit");
                    return;
                }
                JsonObject result = new JsonObject();
                result.add("messages", chat.older((long) Math.min(before, Long.MAX_VALUE), (int) limit));
                Http.json(exchange, 200, result);
                return;
            }
            if (path.equals("chat/me")) {
                ChatLog.Session session = game == null ? null : chat.session(token);
                JsonObject result = new JsonObject();
                if (session == null) {
                    result.add("player", null);
                } else {
                    JsonObject player = new JsonObject();
                    player.addProperty("uuid", session.uuid());
                    player.addProperty("name", session.name());
                    result.add("player", player);
                }
                boolean open;
                synchronized (this) {
                    open = game != null && online;
                }
                result.addProperty("open", open);
                result.addProperty("admin", session != null && game.admin(session.uuid()));
                Http.json(exchange, 200, result);
                return;
            }
            Http.status(exchange, 404);
            return;
        }
        if (!method.equals("POST")) {
            Http.status(exchange, 405);
            return;
        }
        // Only this site's own pages can send JSON with the cookie (SameSite=Strict, and no CORS here).
        String type = exchange.getRequestHeaders().getFirst("Content-Type");
        String from = exchange.getRequestHeaders().getFirst("Sec-Fetch-Site");
        if (type == null || !type.startsWith("application/json") || (from != null && !from.equals("same-origin"))) {
            Http.error(exchange, 403, "Only from the site itself");
            return;
        }
        if (game == null) {
            Http.error(exchange, 503, "The server is offline, so the chat is read-only for now.");
            return;
        }
        JsonObject body;
        try {
            // The settings, with their lists of mods, are the largest thing sent here.
            String text = Http.body(exchange, 16384);
            body = JsonParser.parseString(text == null ? "" : text).getAsJsonObject();
        } catch (RuntimeException e) {
            Http.error(exchange, 400, "A JSON object, please");
            return;
        }
        switch (path) {
            case "chat/link" -> {
                String code = ChatLog.string(body, "code");
                if (code == null || code.length() > 100) {
                    Http.error(exchange, 400, "That link is incomplete. Type /web in game for a new one.");
                    return;
                }
                JsonObject ask = new JsonObject();
                ask.addProperty("code", code);
                Reply reply = ask(() -> game.link(ask));
                if (reply.status() != 200) {
                    Http.json(exchange, reply.status(), reply.json());
                    return;
                }
                JsonObject who = JsonParser.parseString(reply.json()).getAsJsonObject();
                String uuid = who.get("uuid").getAsString();
                String name = who.get("name").getAsString();
                Http.setChatCookie(exchange, chat.signIn(uuid, name), ChatLog.SESSION_MS);
                JsonObject result = new JsonObject();
                JsonObject player = new JsonObject();
                player.addProperty("uuid", uuid);
                player.addProperty("name", name);
                result.add("player", player);
                Http.json(exchange, 200, result);
            }
            case "chat/signout" -> {
                if (token != null) chat.signOut(token);
                Http.setChatCookie(exchange, "", 0);
                JsonObject result = new JsonObject();
                result.add("player", null);
                Http.json(exchange, 200, result);
            }
            case "chat/send" -> {
                ChatLog.Session session = chat.session(token);
                if (session == null) {
                    Http.error(exchange, 401, "Sign in first: type /web in game.");
                    return;
                }
                String given = ChatLog.string(body, "text");
                String text = given == null ? "" : given.replaceAll("§.?|\\p{Cc}", "").trim();
                if (text.isEmpty()) {
                    Http.error(exchange, 400, "Nothing to send.");
                    return;
                }
                if (text.codePointCount(0, text.length()) > CHAT_LENGTH) {
                    Http.error(exchange, 400, "At most " + CHAT_LENGTH + " characters.");
                    return;
                }
                if (!chatLimit.allow(session.uuid())) {
                    Http.error(exchange, 429, "Slow down a little.");
                    return;
                }
                JsonObject say = new JsonObject();
                say.addProperty("uuid", session.uuid());
                say.addProperty("text", text);
                Reply reply = ask(() -> game.say(say));
                if (reply.status() == 403) {
                    chat.signOutEverywhere(session.uuid());
                    Http.setChatCookie(exchange, "", 0);
                }
                Http.json(exchange, reply.status(), reply.status() == 200 ? "{}" : reply.json());
            }
            case "chat/settings" -> {
                ChatLog.Session session = chat.session(token);
                if (session == null) {
                    Http.error(exchange, 401, "Sign in first: type /web in game.");
                    return;
                }
                if (!game.admin(session.uuid())) {
                    Http.error(exchange, 403, "Only the server's operators can change the settings.");
                    return;
                }
                try {
                    JsonObject values = settings.update(body);
                    LOG.info("{} changed the site's settings", session.name());
                    Http.json(exchange, 200, values);
                } catch (IllegalArgumentException e) {
                    Http.error(exchange, 400, e.getMessage());
                }
            }
            default -> Http.status(exchange, 404);
        }
    }

    /** Asks the game something, which answers null if it's too busy or stopping, or the server is away. */
    private Reply ask(java.util.function.Supplier<Reply> question) {
        boolean up;
        synchronized (this) {
            up = online;
        }
        Reply away = Reply.error(503, "The server is offline, so the chat is read-only for now.");
        if (!up) return away;
        Reply reply = question.get();
        return reply == null ? away : reply;
    }

    private void mirrorRequest(HttpExchange exchange, boolean assets) throws IOException, SQLException {
        String given = exchange.getRequestHeaders().getFirst("Authorization");
        boolean allowed = secret != null && given != null && game != null
            && MessageDigest.isEqual(given.getBytes(StandardCharsets.UTF_8), ("Bearer " + secret).getBytes(StandardCharsets.UTF_8));
        if (!allowed) {
            Http.status(exchange, secret == null || game == null ? 404 : 401);
            return;
        }
        if (assets) Backup.sendData(exchange, data);
        else Backup.sendState(exchange, state(), history, chat);
    }
}
