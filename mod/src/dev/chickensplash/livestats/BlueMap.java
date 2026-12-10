package dev.chickensplash.livestats;

import dev.chickensplash.livestats.site.MapRoute;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.server.MinecraftServer;

/**
 * BlueMap, if it's installed: nothing here needs it. The site's Map tab passes everything through
 * to BlueMap's own web server, shown only once that answers (a fresh BlueMap waits for its owner
 * to accept its download first). The icons never use anything of BlueMap's, so the site looks the
 * same with it or without.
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
}
