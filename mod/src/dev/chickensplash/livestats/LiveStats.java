package dev.chickensplash.livestats;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import it.unimi.dsi.fastutil.objects.Object2IntOpenHashMap;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import net.fabricmc.api.DedicatedServerModInitializer;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerLifecycleEvents;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.stats.ServerStatsCounter;
import net.minecraft.stats.Stat;
import net.minecraft.stats.StatType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Once a second, on the server thread, compares every online player's statistics with what was
 * last sent and hands the differences to the {@link Hub}, which streams them to whoever is
 * listening. Everyone online counts, spectators included.
 */
public final class LiveStats implements DedicatedServerModInitializer {
    private static final Logger LOG = LoggerFactory.getLogger("live-stats");
    private static final int DEFAULT_PORT = 8101;
    private static final int TICKS_BETWEEN_UPDATES = 20;

    /** What each online player's stream state is: the stats already sent, in both shapes. */
    private static final class Tracked {
        final String name;
        final Object2IntOpenHashMap<Stat<?>> sent = new Object2IntOpenHashMap<>();
        /** Same layout as the game's stats files: type, then entry, then count. */
        final JsonObject stats = new JsonObject();

        Tracked(String name) {
            this.name = name;
        }
    }

    private final Map<UUID, Tracked> tracked = new HashMap<>();
    private final Map<Stat<?>, String[]> names = new HashMap<>();
    private Hub hub;
    private int ticks;

    @Override
    public void onInitializeServer() {
        ServerLifecycleEvents.SERVER_STARTED.register(server -> {
            int port = port();
            try {
                hub = Hub.start(port);
                LOG.info("Streaming live stats on port {}", port);
            } catch (IOException e) {
                LOG.error("Could not listen on port {}, live stats are off", port, e);
            }
        });
        ServerLifecycleEvents.SERVER_STOPPING.register(server -> {
            if (hub != null) hub.stop();
            hub = null;
        });
        ServerTickEvents.END_SERVER_TICK.register(this::tick);
    }

    private static int port() {
        String value = System.getenv("LIVE_STATS_PORT");
        try {
            return value == null || value.isBlank() ? DEFAULT_PORT : Integer.parseInt(value.trim());
        } catch (NumberFormatException e) {
            LOG.warn("LIVE_STATS_PORT is not a number, using {}", DEFAULT_PORT);
            return DEFAULT_PORT;
        }
    }

    private void tick(MinecraftServer server) {
        if (hub == null || ++ticks % TICKS_BETWEEN_UPDATES != 0) return;
        try {
            publish(server);
        } catch (RuntimeException e) {
            // Never take the server down over a stats stream.
            LOG.error("Live stats update failed, turning them off", e);
            hub.stop();
            hub = null;
        }
    }

    private void publish(MinecraftServer server) {
        List<String> events = new ArrayList<>();
        JsonObject updates = new JsonObject();
        Map<UUID, ServerPlayer> online = new HashMap<>();
        for (ServerPlayer player : server.getPlayerList().getPlayers()) online.put(player.getUUID(), player);

        for (Iterator<UUID> it = tracked.keySet().iterator(); it.hasNext(); ) {
            UUID uuid = it.next();
            if (online.containsKey(uuid)) continue;
            it.remove();
            JsonObject left = new JsonObject();
            left.addProperty("uuid", uuid.toString());
            events.add(Hub.event("leave", left.toString()));
        }

        for (Map.Entry<UUID, ServerPlayer> entry : online.entrySet()) {
            Tracked player = tracked.get(entry.getKey());
            boolean joined = player == null;
            if (joined) {
                player = new Tracked(entry.getValue().getGameProfile().name());
                tracked.put(entry.getKey(), player);
            }
            JsonObject changed = changes(player, entry.getValue().getStats());
            if (joined) events.add(Hub.event("join", json(entry.getKey(), player).toString()));
            else if (changed.size() > 0) updates.add(entry.getKey().toString(), changed);
        }

        if (updates.size() > 0) {
            JsonObject update = new JsonObject();
            update.add("players", updates);
            events.add(Hub.event("update", update.toString()));
        }
        if (events.isEmpty()) return;

        JsonArray players = new JsonArray();
        tracked.forEach((uuid, player) -> players.add(json(uuid, player)));
        JsonObject snapshot = new JsonObject();
        snapshot.add("players", players);
        hub.publish(snapshot.toString(), events);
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

    private static JsonObject json(UUID uuid, Tracked player) {
        JsonObject json = new JsonObject();
        json.addProperty("uuid", uuid.toString());
        json.addProperty("name", player.name);
        json.add("stats", player.stats);
        return json;
    }
}
