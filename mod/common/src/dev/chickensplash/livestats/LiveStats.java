package dev.chickensplash.livestats;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import dev.chickensplash.livestats.site.Assets;
import dev.chickensplash.livestats.site.Game;
import dev.chickensplash.livestats.site.Reply;
import dev.chickensplash.livestats.site.Settings;
import dev.chickensplash.livestats.site.Site;
import it.unimi.dsi.fastutil.objects.Object2IntOpenHashMap;
import java.io.IOException;
import java.io.Reader;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;
import com.mojang.brigadier.CommandDispatcher;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.network.chat.ChatType;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.PlayerChatMessage;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.stats.ServerStatsCounter;
import net.minecraft.stats.Stat;
import net.minecraft.stats.StatType;
import net.minecraft.world.level.storage.LevelResource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The one source of everybody's statistics. At start it reads every player's saved statistics
 * from the world; from then on, once a second on the server thread, it compares each online
 * player's counters with what it last sent and hands the differences to the {@link Hub}, which
 * passes them to the website ({@link Site}) running in this same process. Everyone online counts, spectators included. What each
 * carries goes the same way ({@link Inventories}), read from their saved data for those who are
 * off. Alongside, once a second, how the server is coping ({@link Perf}), and as it happens,
 * what's said in chat, which the site can add to ({@link Chat}), and the statistics of named
 * mobs ({@link Mobs}).
 *
 * <p>The same on Fabric and NeoForge: each loader's entry point (in the fabric and neoforge
 * folders) makes one with its {@link Platform} and passes on the server's start and stop, entities
 * loading and the command registration. Everything else comes through this mod's own mixins,
 * which call the static hooks below.
 */
public final class LiveStats {
    static final Logger LOG = LoggerFactory.getLogger("live-stats");
    private static final int DEFAULT_PORT = 8101;
    private static volatile int sitePort = DEFAULT_PORT;

    private static final class Tracked {
        String name;
        boolean online;
        /** When they were last on, in milliseconds since 1970: the save time for those not seen this run. */
        long seen;
        /** Same layout as the game's stats files: type, then entry, then count. */
        JsonObject stats = new JsonObject();
        /** What has been sent of an online player's counters. */
        Object2IntOpenHashMap<Stat<?>> sent = new Object2IntOpenHashMap<>();
        /** What they carry ({@link Inventories}): as last seen, for those who are off. */
        JsonObject inventory;
        Inventories.Sent sentInventory = new Inventories.Sent();
    }

    private final Map<UUID, Tracked> players = new LinkedHashMap<>();
    private final Map<Stat<?>, String[]> names = new HashMap<>();
    /** What a player leaving had changed since the last look, kept for the next one. */
    private final List<String> leavingEvents = new ArrayList<>();
    private final JsonObject leavingUpdates = new JsonObject();
    private final AtomicBoolean queued = new AtomicBoolean();
    private ScheduledExecutorService clock;
    private Hub hub;
    private Site site;
    private Assets assets;
    private Perf perf;
    private boolean perfFailed;
    private final Chat chat = new Chat(this::publishNow, this::nameOf);
    private static volatile Platform platform;
    private static volatile LiveStats instance;

    /** Once, from the loader's entry point on a dedicated server. */
    public LiveStats(Platform loader) {
        platform = loader;
        instance = this;
        LOG.info("Live stats on {}", loader.name());
    }

    static Platform platform() {
        return platform;
    }

    /** Before the worlds load: mob statistics start here, so every named mob loading is seen. */
    public void starting(MinecraftServer server) {
        Mobs.start(server, this::nameOf);
    }

    /** The server is up: the stats, the clock and the website start. */
    public void started(MinecraftServer server) {
        start(server);
    }

    public void stopping() {
        stop();
        stopSite();
        Mobs.stop();
    }

    /** From the loader's command event. */
    public void commands(CommandDispatcher<CommandSourceStack> dispatcher) {
        chat.register(dispatcher);
    }

    // The hooks this mod's own mixins call (PlayerListMixin, MinecraftServerMixin), on the server thread.

    public static void chatMessage(PlayerChatMessage message, ServerPlayer sender, ChatType.Bound params) {
        LiveStats mod = instance;
        if (mod != null) mod.chat.chat(message, sender, params);
    }

    public static void commandMessage(PlayerChatMessage message, ChatType.Bound params) {
        LiveStats mod = instance;
        if (mod != null) mod.chat.command(message, params);
    }

    public static void systemMessage(Component message, boolean overlay) {
        LiveStats mod = instance;
        if (mod != null) mod.chat.system(message, overlay);
    }

    /** After the game saves the world: named mobs save with it. */
    public static void saved() {
        Mobs.saveNow();
    }

    /** After /reload and /datapack enable|disable: the Mods page lists the data packs again. */
    public static void reloaded(MinecraftServer server) {
        LiveStats mod = instance;
        if (mod == null) return;
        Site listening = mod.site;
        if (listening == null || mod.assets == null) return;
        try {
            listening.datapacks(Datapacks.list(server, mod.assets.folder().resolve("datapacks")));
        } catch (RuntimeException e) {
            LOG.warn("Could not list the data packs again: {}", e.toString());
        }
    }

    /** A player leaving: the last moment their counters can be read, after this they're only on disk. */
    public static void leaving(MinecraftServer server, ServerPlayer player) {
        LiveStats mod = instance;
        if (mod == null) return;
        server.execute(() -> mod.guarded(() -> {
            JsonObject updates = new JsonObject();
            mod.observe(player, mod.leavingEvents, updates);
            updates.entrySet().forEach(entry -> mod.leavingUpdates.add(entry.getKey(), entry.getValue()));
        }));
    }

    private void start(MinecraftServer server) {
        loadSaved(server);
        if (Mobs.active != null) Mobs.active.sweep(server);
        chat.start(server);
        hub = new Hub();
        // A clock of its own rather than the game's ticks, which stop while the server is empty.
        clock = Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("live-stats-clock").factory());
        perf = new Perf(server);
        clock.scheduleAtFixedRate(() -> {
            if (queued.compareAndSet(false, true)) server.execute(() -> {
                queued.set(false);
                guarded(() -> publish(server));
            });
            reportPerf();
        }, 1, 1, TimeUnit.SECONDS);
        startSite(server);
    }

    /**
     * The website, in this process: it follows the hub like any listener. Its databases go with
     * the world (so its backups have them); its settings, icon export and built names and icons
     * live in config/live-stats.
     */
    private void startSite(MinecraftServer server) {
        Path config = server.getFile("config/live-stats");
        int port = sitePort = readPort(config.resolve("server.json"));
        Game game = new Game() {
            @Override
            public BlockingQueue<String> listen() {
                // On the server thread, so no update can fall between the snapshot and joining.
                return ask(server, () -> hub == null ? null : hub.listen(Hub.event("snapshot", snapshot())));
            }

            @Override
            public Reply link(JsonObject body) {
                return ask(server, () -> chat.redeem(body));
            }

            @Override
            public Reply say(JsonObject body) {
                return ask(server, () -> chat.say(body));
            }

            @Override
            public boolean admin(String uuid) {
                try {
                    UUID id = UUID.fromString(uuid);
                    return Boolean.TRUE.equals(ask(server, () -> chat.admin(id)));
                } catch (IllegalArgumentException e) {
                    return false;
                }
            }
        };
        try {
            assets = new Assets(
                config.resolve("cache"),
                () -> MinecraftServer.class.getClassLoader().getResourceAsStream("assets/minecraft/lang/en_us.json"),
                List.of(config.resolve("live-stats-icons"), config.resolve("icons")),
                () -> clientJar(server),
                () -> {
                    List<String> ids = ask(server, () -> players.keySet().stream().map(UUID::toString).toList());
                    return ids == null ? List.of() : ids;
                },
                BuiltInRegistries.ITEM.keySet().stream().map(Object::toString).filter(id -> !id.equals("minecraft:air")).toList());
            Settings settings = Site.settings(config.resolve("site.json"));
            chat.siteUrl(() -> settings.values().get("url").getAsString());
            site = new Site(game, server.getWorldPath(LevelResource.ROOT).resolve("live-stats"), assets.folder(),
                settings, Chat.secret(server), BlueMap.route(server));
            site.mods(server.getServerVersion(), Mods.list(platform, assets.folder().resolve("mods")));
            site.datapacks(Datapacks.list(server, assets.folder().resolve("datapacks")));
            site.start(port);
            assets.start();
            LOG.info("Live stats for {} players: the website is on port {}", players.size(), port);
        } catch (IOException | SQLException | RuntimeException e) {
            LOG.error("Could not start the website on port {}, it's off", port, e);
            if (site != null) site.stop();
            site = null;
        }
    }

    private void stop() {
        if (clock != null) clock.shutdownNow();
        if (hub != null) hub.stop();
        hub = null;
    }

    private void stopSite() {
        if (assets != null) assets.stop();
        if (site != null) site.stop();
        site = null;
    }

    /**
     * From the clock, not the server thread, so a server stuck mid-tick still reports. A failure
     * here only stops the perf events: an exception escaping would stop the whole clock.
     */
    private void reportPerf() {
        Hub listening = hub;
        if (listening == null || perfFailed) return;
        try {
            listening.publish(List.of(perf.event()));
        } catch (RuntimeException e) {
            perfFailed = true;
            LOG.error("Performance figures failed, leaving them out", e);
        }
    }

    /** A chat event, out now rather than with the next second's changes. On the server thread. */
    private void publishNow(String event) {
        guarded(() -> hub.publish(List.of(event)));
    }

    /** The name someone last played under, if they ever have. On the server thread. */
    private String nameOf(UUID uuid) {
        Tracked player = players.get(uuid);
        return player == null ? null : player.name;
    }

    /** Never take the server down over a stats stream. */
    private void guarded(Runnable work) {
        if (hub == null) return;
        try {
            work.run();
        } catch (RuntimeException e) {
            LOG.error("Live stats failed, turning them off", e);
            stop();
        }
    }

    private static <T> T ask(MinecraftServer server, Supplier<T> question) {
        try {
            return server.submit(question).get(5, TimeUnit.SECONDS);
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * A Minecraft client jar for flat textures, if the owner put one in config/live-stats/client.jar;
     * otherwise null, and icons come only from an export (never from BlueMap's copy, so the site
     * looks the same with BlueMap or without).
     */
    private static Path clientJar(MinecraftServer server) {
        Path own = server.getFile("config/live-stats/client.jar");
        return Files.isRegularFile(own) ? own : null;
    }

    static int port() {
        return sitePort;
    }

    /**
     * The site's port, from config/live-stats/server.json: what only the server's owner sets, by
     * hand, as the site can't change it while it's running on it. Made with the default on first start.
     */
    private static int readPort(Path file) {
        if (!Files.isRegularFile(file)) {
            try {
                Files.createDirectories(file.getParent());
                Files.writeString(file, "{\n  \"port\": " + DEFAULT_PORT + "\n}\n");
            } catch (IOException e) {
                LOG.warn("Could not write {}: {}", file, e.toString());
            }
            return DEFAULT_PORT;
        }
        try (Reader reader = Files.newBufferedReader(file)) {
            JsonElement value = JsonParser.parseReader(reader).getAsJsonObject().get("port");
            if (value == null) return DEFAULT_PORT;
            int port = value.getAsInt();
            if (port >= 1 && port <= 65535) return port;
        } catch (IOException | RuntimeException e) {
            // Falls through to the warning.
        }
        LOG.warn("{} has no usable port, using {}", file, DEFAULT_PORT);
        return DEFAULT_PORT;
    }
    /** Everyone who has ever played, from the stats files the server saves, named from its user cache. */
    private void loadSaved(MinecraftServer server) {
        Map<String, String> cached = new HashMap<>();
        try (Reader reader = Files.newBufferedReader(server.getFile("usercache.json"))) {
            for (JsonElement entry : JsonParser.parseReader(reader).getAsJsonArray()) {
                JsonObject user = entry.getAsJsonObject();
                cached.put(user.get("uuid").getAsString(), user.get("name").getAsString());
            }
        } catch (IOException | RuntimeException e) {
            LOG.warn("No usable usercache.json, players not seen this run go by the start of their id");
        }
        Path saves = server.getWorldPath(LevelResource.PLAYER_DATA_DIR);
        Path dir = server.getWorldPath(LevelResource.PLAYER_STATS_DIR);
        try (DirectoryStream<Path> files = Files.newDirectoryStream(dir, "*.json")) {
            for (Path file : files) {
                String id = file.getFileName().toString().replaceFirst("\\.json$", "");
                try (Reader reader = Files.newBufferedReader(file)) {
                    Tracked player = new Tracked();
                    player.name = cached.getOrDefault(id, id.substring(0, 8));
                    player.seen = Files.getLastModifiedTime(file).toMillis();
                    JsonObject saved = JsonParser.parseReader(reader).getAsJsonObject().getAsJsonObject("stats");
                    if (saved != null) player.stats = saved;
                    player.inventory = savedInventory(server, saves.resolve(id + ".dat"));
                    players.put(UUID.fromString(id), player);
                } catch (IOException | RuntimeException e) {
                    LOG.warn("Skipping {}: {}", file.getFileName(), e.toString());
                }
            }
        } catch (IOException e) {
            LOG.warn("Could not read saved stats from {}", dir, e);
        }
    }

    private static JsonObject savedInventory(MinecraftServer server, Path file) {
        if (!Files.isRegularFile(file)) return null;
        try {
            return Inventories.saved(file, server.registryAccess());
        } catch (IOException | RuntimeException e) {
            LOG.warn("No inventory from {}: {}", file.getFileName(), e.toString());
            return null;
        }
    }

    private void publish(MinecraftServer server) {
        List<String> events = new ArrayList<>(leavingEvents);
        JsonObject updates = new JsonObject();
        leavingUpdates.entrySet().forEach(entry -> updates.add(entry.getKey(), entry.getValue()));
        leavingEvents.clear();
        leavingUpdates.entrySet().clear();

        Set<UUID> online = new HashSet<>();
        for (ServerPlayer player : server.getPlayerList().getPlayers()) {
            online.add(player.getUUID());
            observe(player, events, updates);
        }
        if (updates.size() > 0) {
            JsonObject update = new JsonObject();
            update.add("players", updates);
            events.add(Hub.event("update", update.toString()));
        }
        players.forEach((uuid, player) -> {
            if (!player.online || online.contains(uuid)) return;
            player.online = false;
            player.seen = System.currentTimeMillis();
            player.sent = new Object2IntOpenHashMap<>();
            player.sentInventory = new Inventories.Sent();
            JsonObject left = new JsonObject();
            left.addProperty("uuid", uuid.toString());
            left.addProperty("seen", player.seen);
            events.add(Hub.event("leave", left.toString()));
        });
        if (Mobs.active != null) Mobs.active.publish(events);
        if (!events.isEmpty()) hub.publish(events);
        perf.countWorld();
    }

    /** Notes a player being on: a "join" if that's news, otherwise whatever moved since last time. */
    private void observe(ServerPlayer online, List<String> events, JsonObject updates) {
        UUID uuid = online.getUUID();
        Tracked player = players.computeIfAbsent(uuid, id -> new Tracked());
        boolean joined = !player.online;
        if (joined) {
            player.online = true;
            player.name = online.getGameProfile().name();
            // Start over from the counters themselves rather than trust what was read from disk.
            player.stats = new JsonObject();
            player.sent = new Object2IntOpenHashMap<>();
            player.sentInventory = new Inventories.Sent();
        }
        JsonObject changed = changes(player, online.getStats());
        JsonObject carried = Inventories.changes(online, player.sentInventory, joined, online.level().registryAccess());
        if (joined) {
            player.inventory = carried;
            events.add(Hub.event("join", json(uuid, player).toString()));
            return;
        }
        if (changed.size() > 0) updates.add(uuid.toString(), changed);
        if (carried != null) {
            Inventories.apply(player.inventory, carried);
            JsonObject inventory = new JsonObject();
            inventory.addProperty("uuid", uuid.toString());
            inventory.add("inventory", carried);
            events.add(Hub.event("inventory", inventory.toString()));
        }
    }

    /** Brings what was sent for this player up to date, and returns only what moved. */
    private JsonObject changes(Tracked player, ServerStatsCounter counter) {
        JsonObject changed = new JsonObject();
        for (StatType<?> type : BuiltInRegistries.STAT_TYPE) {
            for (Stat<?> stat : type) {
                int value = counter.getValue(stat);
                if (value == player.sent.getInt(stat)) continue;
                player.sent.put(stat, value);
                String[] name = names.computeIfAbsent(stat, LiveStats::name);
                group(changed, name[0]).addProperty(name[1], value);
                group(player.stats, name[0]).addProperty(name[1], value);
            }
        }
        return changed;
    }

    private static JsonObject group(JsonObject parent, String type) {
        JsonObject group = parent.getAsJsonObject(type);
        if (group == null) parent.add(type, group = new JsonObject());
        return group;
    }

    /** The two ids a stats file uses, such as "minecraft:mined" and "minecraft:stone". */
    private static <T> String[] name(Stat<T> stat) {
        StatType<T> type = stat.getType();
        return new String[] {
            String.valueOf(BuiltInRegistries.STAT_TYPE.getKey(type)),
            String.valueOf(type.getRegistry().getKey(stat.getValue())),
        };
    }

    /** Everybody, on or not. Only built when a listener joins. */
    private String snapshot() {
        JsonArray list = new JsonArray();
        players.forEach((uuid, player) -> list.add(json(uuid, player)));
        JsonObject snapshot = new JsonObject();
        snapshot.add("players", list);
        snapshot.add("mobs", Mobs.active == null ? new JsonArray() : Mobs.active.snapshot());
        return snapshot.toString();
    }

    private static JsonObject json(UUID uuid, Tracked player) {
        JsonObject json = new JsonObject();
        json.addProperty("uuid", uuid.toString());
        json.addProperty("name", player.name);
        json.addProperty("online", player.online);
        json.addProperty("seen", player.seen);
        json.add("stats", player.stats);
        if (player.inventory != null) json.add("inventory", player.inventory);
        return json;
    }
}
