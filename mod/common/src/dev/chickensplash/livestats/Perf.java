package dev.chickensplash.livestats;

import com.google.gson.JsonObject;
import com.sun.management.OperatingSystemMXBean;
import java.io.IOException;
import java.lang.management.GarbageCollectorMXBean;
import java.lang.management.ManagementFactory;
import java.lang.management.MemoryUsage;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;

/**
 * How the server is coping, for the "perf" event: tick rate and tick times, CPU, memory and
 * garbage collection, and how much world is loaded.
 *
 * {@link #event} runs on the mod's own clock rather than the server thread, so a server stuck in
 * a long tick still reports (its tick rate falling to nothing) instead of going quiet. What it
 * reads of the game there is a counter and an array of recent tick times, where a torn read only
 * means a number a tick out of date. Chunks and entities can only be counted on the server
 * thread, so {@link #countWorld} does that once a second and leaves the result here.
 */
final class Perf {
    /** The tick rate is worked out over this many seconds, so one late tick doesn't make it jump. */
    private static final int WINDOW = 5;
    private static final long GAP_NANOS = 2_500_000_000L;
    private static final Path STATUS = Path.of("/proc/self/status");

    private final MinecraftServer server;
    private final OperatingSystemMXBean os = ManagementFactory.getPlatformMXBean(OperatingSystemMXBean.class);
    /** [nanoTime, tick count] a second apart, oldest first. */
    private final ArrayDeque<long[]> ticks = new ArrayDeque<>();
    private long gcMillis = -1;
    private volatile int chunks;
    private volatile int entities;
    /** The game's count of ticks with nobody on, and after how many it pauses: null if it can't be read. */
    private final Field emptyTicks;
    private final int pauseAfterTicks;

    Perf(MinecraftServer server) {
        this.server = server;
        // isPaused() is only the single-player pause menu: a dedicated server waiting for players
        // (pause-when-empty-seconds) says so nowhere public, so read the game's own counter.
        Field field = null;
        int after = 0;
        try {
            Method seconds = MinecraftServer.class.getDeclaredMethod("pauseWhenEmptySeconds");
            seconds.setAccessible(true);
            after = (int) seconds.invoke(server) * 20;
            field = MinecraftServer.class.getDeclaredField("emptyTicks");
            field.setAccessible(true);
        } catch (ReflectiveOperationException | RuntimeException e) {
            LiveStats.LOG.warn("Can't tell when the server pauses while empty: {}", e.toString());
            field = null;
        }
        emptyTicks = field;
        pauseAfterTicks = after;
    }

    /** Waiting for players: the game stops ticking a set time after the last one leaves. */
    private boolean pausedEmpty() {
        if (emptyTicks == null || pauseAfterTicks <= 0) return false;
        try {
            return emptyTicks.getInt(server) >= pauseAfterTicks;
        } catch (IllegalAccessException e) {
            return false;
        }
    }

    /** On the server thread. */
    void countWorld() {
        int chunks = 0;
        int entities = 0;
        for (ServerLevel level : server.getAllLevels()) {
            chunks += level.getChunkSource().getLoadedChunksCount();
            for (var ignored : level.getAllEntities()) entities++;
        }
        this.chunks = chunks;
        this.entities = entities;
    }

    /** On the clock, once a second. */
    String event() {
        long now = System.nanoTime();
        // A gap means the whole process was stopped (the container's autopause) or only just
        // started: ticks counted across it would read as a crawl, so start the window afresh.
        if (!ticks.isEmpty() && now - ticks.getLast()[0] > GAP_NANOS) ticks.clear();
        ticks.addLast(new long[] {now, server.getTickCount()});
        if (ticks.size() > WINDOW + 1) ticks.removeFirst();
        long[] first = ticks.getFirst();
        double seconds = (now - first[0]) / 1e9;
        float target = server.tickRateManager().tickrate();
        // With no window yet, what the game's own tick times allow for.
        double tps = seconds > 0.5
            ? (server.getTickCount() - first[1]) / seconds
            : Math.min(target, 1e9 / Math.max(1, server.getAverageTickTimeNanos()));

        long most = 0;
        for (long nanos : server.getTickTimesNanos()) most = Math.max(most, nanos);
        MemoryUsage heap = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();

        JsonObject json = new JsonObject();
        json.addProperty("at", System.currentTimeMillis());
        json.addProperty("tps", round(tps, 2));
        json.addProperty("target", target);
        // The game's own average and slowest of its last 100 ticks.
        json.addProperty("mspt", round(server.getAverageTickTimeNanos() / 1e6, 2));
        json.addProperty("msptMax", round(most / 1e6, 2));
        // Waiting for players (pause-when-empty-seconds) or frozen with /tick freeze: not lag.
        json.addProperty("paused", pausedEmpty() || server.isPaused() || server.tickRateManager().isFrozen());
        // Share of the whole machine, 0 to 1, as the JVM sees it (the container's limit, if any).
        json.addProperty("cpu", round(Math.max(0, os.getProcessCpuLoad()), 4));
        json.addProperty("cores", os.getAvailableProcessors());
        json.addProperty("heapUsed", heap.getUsed());
        json.addProperty("heapCommitted", heap.getCommitted());
        json.addProperty("heapMax", heap.getMax());
        json.addProperty("rss", rss());
        json.addProperty("memTotal", os.getTotalMemorySize());
        json.addProperty("gcMs", gcSinceLast());
        json.addProperty("players", server.getPlayerCount());
        json.addProperty("chunks", chunks);
        json.addProperty("entities", entities);
        return Hub.event("perf", json.toString());
    }

    /** Milliseconds spent collecting garbage since the last call. */
    private long gcSinceLast() {
        long total = 0;
        for (GarbageCollectorMXBean gc : ManagementFactory.getGarbageCollectorMXBeans()) total += Math.max(0, gc.getCollectionTime());
        long since = gcMillis < 0 ? 0 : total - gcMillis;
        gcMillis = total;
        return since;
    }

    /** The whole process's resident memory, heap and everything else, in bytes: 0 if unknown. */
    private static long rss() {
        try {
            for (String line : Files.readAllLines(STATUS)) {
                if (line.startsWith("VmRSS:")) return Long.parseLong(line.replaceAll("[^0-9]", "")) * 1024;
            }
        } catch (IOException | RuntimeException e) {
            // Not Linux, or not allowed: leave it out.
        }
        return 0;
    }

    private static double round(double n, int places) {
        double scale = Math.pow(10, places);
        return Math.round(n * scale) / scale;
    }
}
