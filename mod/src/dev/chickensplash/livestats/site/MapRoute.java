package dev.chickensplash.livestats.site;

import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.regex.Pattern;

/**
 * The Map tab: BlueMap's web app at /map/. In the game, everything is passed through to
 * BlueMap's own web server ({@link #proxy}); in the mirror, it's served from a copy of BlueMap's
 * webroot ({@link #files}), with nobody online.
 */
public interface MapRoute {
    /** Whether there's a map to show at all. */
    boolean available();

    /** Answers for /map/&lt;path&gt;, path without the leading slash. */
    void handle(HttpExchange exchange, String path) throws IOException;

    Pattern TILE = Pattern.compile("^maps/[^/]+/tiles/.*");
    Pattern LIVE = Pattern.compile("^maps/[^/]+/live/(.*)$");

    /** What the map gets for live data while BlueMap is away: nobody online. */
    private static void noLiveData(HttpExchange exchange, String path) throws IOException {
        if (path.endsWith("/live/sse")) {
            // 204 tells the browser to stop asking.
            Http.status(exchange, 204);
            return;
        }
        exchange.getResponseHeaders().set("Cache-Control", "no-cache");
        String body = path.endsWith("/players.json") ? "{\"players\":[]}" : "{}";
        Http.send(exchange, 200, "application/json", body.getBytes(StandardCharsets.UTF_8), false);
    }

    /** Everything from BlueMap's own web server, such as http://127.0.0.1:8100. */
    static MapRoute proxy(String base) {
        HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).followRedirects(HttpClient.Redirect.NEVER).build();
        String root = base.replaceFirst("/+$", "");
        List<String> passOn = List.of("Accept-Encoding", "If-None-Match", "If-Modified-Since", "Range");
        List<String> passBack = List.of("Content-Type", "Content-Encoding", "Cache-Control", "ETag", "Last-Modified", "Content-Range", "Accept-Ranges");
        return new MapRoute() {
            private volatile long checkedAt;
            private volatile boolean up;

            /** Whether BlueMap's web server answers, asked at most every 30 seconds. */
            @Override
            public boolean available() {
                long now = System.currentTimeMillis();
                if (now - checkedAt > 30_000) {
                    checkedAt = now;
                    try {
                        // GET, not HEAD: some BlueMap versions answer HEAD with 400.
                        HttpRequest probe = HttpRequest.newBuilder(URI.create(root + "/")).timeout(Duration.ofSeconds(2)).GET().build();
                        up = client.send(probe, HttpResponse.BodyHandlers.discarding()).statusCode() < 400;
                    } catch (IOException e) {
                        up = false;
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        up = false;
                    }
                }
                return up;
            }

            @Override
            public void handle(HttpExchange exchange, String path) throws IOException {
                String method = exchange.getRequestMethod();
                if (!method.equals("GET") && !method.equals("HEAD")) {
                    Http.status(exchange, 405);
                    return;
                }
                String query = exchange.getRequestURI().getRawQuery();
                boolean live = LIVE.matcher(path).matches();
                boolean sse = path.endsWith("/live/sse");
                HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(root + "/" + path + (query == null ? "" : "?" + query)))
                    .method(method, HttpRequest.BodyPublishers.noBody());
                if (!sse) request.timeout(Duration.ofSeconds(30));
                for (String header : passOn) {
                    String value = exchange.getRequestHeaders().getFirst(header);
                    if (value != null) request.header(header, value);
                }
                HttpResponse<InputStream> response;
                try {
                    response = client.send(request.build(), HttpResponse.BodyHandlers.ofInputStream());
                } catch (IOException e) {
                    if (live) noLiveData(exchange, path);
                    else Http.status(exchange, 502);
                    return;
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    Http.status(exchange, 503);
                    return;
                }
                try (InputStream in = response.body()) {
                    for (String header : passBack) {
                        response.headers().firstValue(header).ifPresent(v -> exchange.getResponseHeaders().set(header, v));
                    }
                    int status = response.statusCode();
                    // Parts of the world nobody has rendered yet; mustn't be kept, as they're usually rendered soon.
                    if (status == 404 && TILE.matcher(path).matches()) status = 204;
                    if (live || status == 204) exchange.getResponseHeaders().set("Cache-Control", "no-store");
                    if (sse) exchange.getResponseHeaders().set("X-Accel-Buffering", "no");
                    boolean empty = method.equals("HEAD") || status == 204 || status == 304;
                    exchange.sendResponseHeaders(status, empty ? -1 : 0);
                    if (empty) return;
                    try (OutputStream out = exchange.getResponseBody()) {
                        byte[] buffer = new byte[16 * 1024];
                        for (int n; (n = in.read(buffer)) >= 0; ) {
                            out.write(buffer, 0, n);
                            if (sse) out.flush();
                        }
                    }
                }
            }
        };
    }

    /** A copy of BlueMap's webroot, as the mirror keeps it; no live data. */
    static MapRoute files(Path root) {
        Path base = root.toAbsolutePath().normalize();
        return new MapRoute() {
            @Override
            public boolean available() {
                return Files.isRegularFile(base.resolve("index.html"));
            }

            @Override
            public void handle(HttpExchange exchange, String path) throws IOException {
                String method = exchange.getRequestMethod();
                if (!method.equals("GET") && !method.equals("HEAD")) {
                    Http.status(exchange, 405);
                    return;
                }
                if (LIVE.matcher(path).matches()) {
                    noLiveData(exchange, path);
                    return;
                }
                Path file = base.resolve(path.isEmpty() || path.endsWith("/") ? path + "index.html" : path).normalize();
                if (!file.startsWith(base)) {
                    Http.status(exchange, 404);
                    return;
                }
                exchange.getResponseHeaders().set("Cache-Control", "no-cache");
                if (Files.isRegularFile(file)) {
                    Web.stream(exchange, file, Web.type(file.toString()), null);
                    return;
                }
                // Hires tiles and textures.json are only kept gzipped.
                Path gz = file.resolveSibling(file.getFileName() + ".gz");
                if (Files.isRegularFile(gz)) {
                    Web.stream(exchange, gz, Web.type(file.toString()), "gzip");
                    return;
                }
                if (TILE.matcher(path).matches()) {
                    exchange.getResponseHeaders().set("Cache-Control", "no-store");
                    Http.status(exchange, 204);
                    return;
                }
                Http.status(exchange, 404);
            }
        };
    }
}
