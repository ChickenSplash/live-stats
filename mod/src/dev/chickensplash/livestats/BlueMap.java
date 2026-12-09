package dev.chickensplash.livestats;

import dev.chickensplash.livestats.site.MapRoute;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.server.MinecraftServer;

/**
 * BlueMap, if it's installed: nothing here needs it. The site's Map tab passes everything through
 * to BlueMap's own web server, and the icons can borrow the textures from the Minecraft client jar
 * BlueMap downloads.
 *
 * LIVE_STATS_BLUEMAP sets where BlueMap's web server is (such as http://127.0.0.1:8100), or "off".
 */
final class BlueMap {
    private BlueMap() {}

    private static final Pattern ENABLED = Pattern.compile("(?m)^\\s*enabled\\s*[:=]\\s*(true|false)");
    private static final Pattern PORT = Pattern.compile("(?m)^\\s*port\\s*[:=]\\s*(\\d+)");

    /** How the site reaches BlueMap's web server, or null if there's no map to show. */
    static MapRoute route(MinecraftServer server) {
        String set = System.getenv("LIVE_STATS_BLUEMAP");
        if (set != null && !set.isBlank()) return set.strip().equals("off") ? null : MapRoute.proxy(set.strip());
        if (!FabricLoader.getInstance().isModLoaded("bluemap")) return null;
        int port = 8100;
        try {
            String conf = Files.readString(server.getFile("config/bluemap/webserver.conf"));
            Matcher enabled = ENABLED.matcher(conf);
            if (enabled.find() && enabled.group(1).equals("false")) {
                LiveStats.LOG.info("BlueMap's web server is off, so the site has no map");
                return null;
            }
            Matcher found = PORT.matcher(conf);
            if (found.find()) port = Integer.parseInt(found.group(1));
        } catch (IOException | RuntimeException e) {
            // BlueMap's defaults.
        }
        LiveStats.LOG.info("The site's map is BlueMap, on port {}", port);
        return MapRoute.proxy("http://127.0.0.1:" + port);
    }

    /**
     * A Minecraft client jar for flat textures: config/live-stats/client.jar if someone put one
     * there, otherwise the newest one BlueMap downloaded, otherwise null.
     */
    static Path texturesJar(MinecraftServer server) {
        Path own = server.getFile("config/live-stats/client.jar");
        if (Files.isRegularFile(own)) return own;
        Path bluemap = server.getFile("bluemap");
        if (!Files.isDirectory(bluemap)) return null;
        try (Stream<Path> files = Files.list(bluemap)) {
            return files
                .filter(p -> p.getFileName().toString().matches("minecraft-client-.*\\.jar"))
                .max(Comparator.comparingLong(p -> p.toFile().lastModified()))
                .orElse(null);
        } catch (IOException e) {
            return null;
        }
    }
}
