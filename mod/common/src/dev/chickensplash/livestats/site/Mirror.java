package dev.chickensplash.livestats.site;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;

/**
 * The site on its own, with no game: a read-only copy for while the Minecraft server is off.
 * Every few minutes it takes a fresh copy from the mod (GET /api/mirror, and /api/mirror/data
 * when the names and icons have changed) and serves exactly the site the mod does, with everyone
 * offline and the chat read-only. Put it behind a proxy that prefers the mod and falls back to
 * this (docker/ has one for nginx).
 *
 * <pre>
 *   java -cp live-stats.jar:sqlite-jdbc.jar:gson.jar:slf4j-api.jar:slf4j-simple.jar dev.chickensplash.livestats.site.Mirror
 *
 *   LIVE_STATS_URL     the mod's site, e.g. http://192.168.1.37:8101
 *   LIVE_STATS_SECRET  the mod's config/live-stats.secret
 *   STORE              where to keep the copies (default ./mirror)
 *   MAP                a copy of BlueMap's webroot to serve at /map/, if any
 *   PORT               to listen on (default 8080)
 *   EVERY              seconds between copies (default 120)
 * </pre>
 */
public final class Mirror {
    private Mirror() {}

    public static void main(String[] args) throws Exception {
        String upstream = env("LIVE_STATS_URL", "http://localhost:8101").replaceFirst("/+$", "");
        String secret = env("LIVE_STATS_SECRET", "").trim();
        Path store = Path.of(env("STORE", "mirror"));
        String mapDir = env("MAP", "");
        int port = Integer.parseInt(env("PORT", "8080"));
        long every = Long.parseLong(env("EVERY", "120")) * 1000;
        if (secret.isEmpty()) {
            Site.LOG.error("LIVE_STATS_SECRET is needed to take copies from the mod");
            System.exit(2);
        }

        Files.createDirectories(store.resolve("copies"));
        Files.createDirectories(store.resolve("data"));
        Path start = newest(store.resolve("copies"));
        Path empty = store.resolve("empty");
        Settings settings = new Settings(new JsonObject());
        MapRoute map = mapDir.isEmpty() ? null : MapRoute.files(Path.of(mapDir));
        Path data = newest(store.resolve("data"));
        Site site = new Site(null, start != null ? start : empty, data, settings, null, map);
        if (start != null) {
            site.load(state(start), start, data);
            Site.LOG.info("Serving the copy in {}", start);
        }
        site.start(port);

        HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        Path current = start;
        Path currentData = data;
        String dataTag = currentData == null ? null : Files.readString(currentData.resolve(".tag"), java.nio.charset.StandardCharsets.UTF_8).trim();
        boolean failing = false;
        while (true) {
            try {
                Path fresh = Files.createDirectories(store.resolve("copies").resolve(String.valueOf(System.currentTimeMillis())));
                try {
                    fetch(client, upstream + "/api/mirror", secret, null, fresh);
                } catch (IOException | RuntimeException e) {
                    Backup.delete(fresh);
                    throw e;
                }
                Path freshData = currentData;
                Path pulled = Files.createDirectories(store.resolve("data").resolve(String.valueOf(System.currentTimeMillis())));
                String tag = fetch(client, upstream + "/api/mirror/data", secret, dataTag, pulled);
                if (tag != null) {
                    Files.writeString(pulled.resolve(".tag"), tag);
                    freshData = pulled;
                    dataTag = tag;
                } else {
                    Backup.delete(pulled);
                }
                site.load(state(fresh), fresh, freshData);
                // The mod answers, so nginx sends new requests there again. Pages still following
                // this copy's stream (they connected while the server was down) would otherwise
                // stay "offline" for good: end their streams, and they reconnect to the mod.
                int moved = site.endStreams();
                if (moved > 0) Site.LOG.info("The mod is back: sent {} open page(s) back to it", moved);
                if (current != null) Backup.delete(current);
                if (currentData != null && currentData != freshData) Backup.delete(currentData);
                current = fresh;
                currentData = freshData;
                Backup.delete(empty);
                if (failing) Site.LOG.info("Copying from {} again", upstream);
                failing = false;
            } catch (IOException | RuntimeException e) {
                if (!failing) Site.LOG.info("Can't copy from {} ({}), serving the last copy", upstream, e.toString());
                failing = true;
            }
            // While the mod is away, look every few seconds, so pages go back to it soon after it returns.
            for (long waited = 0; waited < every; waited += PROBE_MS) {
                Thread.sleep(Math.min(PROBE_MS, every - waited));
                if (failing && answers(client, upstream)) break;
            }
        }
    }

    private static final long PROBE_MS = 15_000;

    /** Whether the mod's site answers at all (its health check, no secret needed). */
    private static boolean answers(HttpClient client, String upstream) {
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(upstream + "/healthz")).timeout(Duration.ofSeconds(5)).build();
            return client.send(req, HttpResponse.BodyHandlers.discarding()).statusCode() == 200;
        } catch (IOException | RuntimeException e) {
            return false;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }

    private static JsonObject state(Path dir) throws IOException {
        return JsonParser.parseString(Files.readString(dir.resolve("state.json"))).getAsJsonObject();
    }

    /** The newest folder of copies that finished (the names are times), or null. */
    private static Path newest(Path dir) throws IOException {
        try (Stream<Path> folders = Files.list(dir)) {
            List<Path> done = folders
                .filter(p -> Files.isRegularFile(p.resolve("state.json")) || Files.isRegularFile(p.resolve(".tag")))
                .sorted(Comparator.comparing(p -> Long.parseLong(p.getFileName().toString())))
                .toList();
            for (int i = 0; i < done.size() - 1; i++) Backup.delete(done.get(i));
            return done.isEmpty() ? null : done.getLast();
        }
    }

    /** Fetches a zip into a folder. Returns its ETag, or null if it hasn't changed since tag. */
    private static String fetch(HttpClient client, String url, String secret, String tag, Path into) throws IOException {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(url))
            .timeout(Duration.ofMinutes(2))
            .header("Authorization", "Bearer " + secret);
        if (tag != null) request.header("If-None-Match", tag);
        HttpResponse<InputStream> response;
        try {
            response = client.send(request.build(), HttpResponse.BodyHandlers.ofInputStream());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("interrupted");
        }
        try (InputStream in = response.body()) {
            if (response.statusCode() == 304) return null;
            if (response.statusCode() == 401) throw new IOException("the mod refused the secret: check LIVE_STATS_SECRET");
            if (response.statusCode() != 200) throw new IOException("status " + response.statusCode());
            Backup.unzip(in, into);
        }
        return response.headers().firstValue("ETag").orElse("\"none\"");
    }
}
