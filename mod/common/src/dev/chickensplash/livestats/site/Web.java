package dev.chickensplash.livestats.site;

import com.google.gson.JsonObject;
import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Files: the app itself, built into the jar under {@code web/} (each text file beside a gzipped
 * copy made at build time), and folders on disk such as the names and icons at /data/.
 */
final class Web {
    private static final Map<String, String> TYPES = Map.ofEntries(
        Map.entry("html", "text/html; charset=utf-8"),
        Map.entry("js", "text/javascript; charset=utf-8"),
        Map.entry("css", "text/css; charset=utf-8"),
        Map.entry("json", "application/json"),
        Map.entry("svg", "image/svg+xml"),
        Map.entry("png", "image/png"),
        Map.entry("ico", "image/x-icon"),
        Map.entry("ogg", "audio/ogg"),
        Map.entry("woff2", "font/woff2"),
        Map.entry("woff", "font/woff"),
        Map.entry("txt", "text/plain; charset=utf-8"),
        Map.entry("webmanifest", "application/manifest+json"),
        Map.entry("zip", "application/zip"));

    /** The jar's files as read, plain and gzipped, by path; empty for those that aren't there. */
    private final Map<String, Optional<byte[]>> cache = new ConcurrentHashMap<>();

    static String type(String path) {
        int dot = path.lastIndexOf('.');
        String ext = dot < 0 ? "" : path.substring(dot + 1).toLowerCase();
        return TYPES.getOrDefault(ext, "application/octet-stream");
    }

    private Optional<byte[]> resource(String path) {
        return cache.computeIfAbsent(path, p -> {
            try (InputStream in = Web.class.getResourceAsStream("/web" + p)) {
                return in == null ? Optional.empty() : Optional.of(in.readAllBytes());
            } catch (IOException e) {
                return Optional.empty();
            }
        });
    }

    /** The app: a file of it if there is one, otherwise index.html for the page to route itself. */
    void app(HttpExchange exchange, String path, JsonObject settings) throws IOException {
        String method = exchange.getRequestMethod();
        if (!method.equals("GET") && !method.equals("HEAD")) {
            Http.status(exchange, 405);
            return;
        }
        if (!path.equals("/") && !path.endsWith("/") && resource(path).isPresent()) {
            // Hashed build output never changes under the same name.
            String cache = path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
            exchange.getResponseHeaders().set("Cache-Control", cache);
            exchange.getResponseHeaders().add("Vary", "Accept-Encoding");
            Optional<byte[]> gz = Http.gzipOk(exchange) ? resource(path + ".gz") : Optional.empty();
            if (gz.isPresent()) {
                exchange.getResponseHeaders().set("Content-Encoding", "gzip");
                Http.send(exchange, 200, type(path), gz.get(), false);
            } else {
                Http.send(exchange, 200, type(path), resource(path).get(), false);
            }
            return;
        }
        // A missing file (something with an extension) is a 404, not the app.
        String last = path.substring(path.lastIndexOf('/') + 1);
        if (last.contains(".") || path.startsWith("/assets/")) {
            Http.status(exchange, 404);
            return;
        }
        Optional<byte[]> index = resource("/index.html");
        if (index.isEmpty()) {
            Http.send(exchange, 500, "text/plain", "The site wasn't built into this jar.\n".getBytes(StandardCharsets.UTF_8), false);
            return;
        }
        exchange.getResponseHeaders().set("Cache-Control", "no-cache");
        Http.send(exchange, 200, type("index.html"), page(new String(index.get(), StandardCharsets.UTF_8), settings), true);
    }

    /** index.html with the site's own name and description, so links shared elsewhere show them. */
    private static byte[] page(String html, JsonObject settings) {
        String name = escape(settings.get("name").getAsString());
        String description = escape(settings.get("description").getAsString());
        html = html.replaceFirst("<title>[^<]*</title>", "<title>" + java.util.regex.Matcher.quoteReplacement(name) + " · Stats</title>");
        html = html.replaceFirst("<meta name=\"description\" content=\"[^\"]*\"",
            java.util.regex.Matcher.quoteReplacement("<meta name=\"description\" content=\"" + description + "\""));
        return html.getBytes(StandardCharsets.UTF_8);
    }

    private static String escape(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    /** A file from a folder on disk, never from outside it. */
    void file(HttpExchange exchange, Path root, String relative, String cacheControl) throws IOException {
        String method = exchange.getRequestMethod();
        if (!method.equals("GET") && !method.equals("HEAD")) {
            Http.status(exchange, 405);
            return;
        }
        if (root == null || relative.isEmpty()) {
            Http.status(exchange, 404);
            return;
        }
        Path base = root.toAbsolutePath().normalize();
        Path file = base.resolve(relative).normalize();
        if (!file.startsWith(base) || !Files.isRegularFile(file)) {
            Http.status(exchange, 404);
            return;
        }
        exchange.getResponseHeaders().set("Cache-Control", cacheControl);
        // An ETag from size and time, so a browser checking its copy gets a 304 rather than the file again.
        String tag = "\"" + Long.toHexString(Files.size(file)) + "-" + Long.toHexString(Files.getLastModifiedTime(file).toMillis()) + "\"";
        exchange.getResponseHeaders().set("ETag", tag);
        if (matches(exchange.getRequestHeaders().getFirst("If-None-Match"), tag)) {
            exchange.sendResponseHeaders(304, -1);
            exchange.close();
            return;
        }
        stream(exchange, file, type(file.toString()), null);
    }

    /** Whether If-None-Match names this tag: a list, maybe weak (Cloudflare weakens tags when it compresses), or "*". */
    static boolean matches(String ifNoneMatch, String tag) {
        if (ifNoneMatch == null) return false;
        for (String one : ifNoneMatch.split(",")) {
            String t = one.strip();
            if (t.startsWith("W/")) t = t.substring(2);
            if (t.equals(tag) || t.equals("*")) return true;
        }
        return false;
    }

    /** Sends a file as it is on disk, encoding (such as gzip) said if given. */
    static void stream(HttpExchange exchange, Path file, String type, String encoding) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", type);
        if (encoding != null) exchange.getResponseHeaders().set("Content-Encoding", encoding);
        long size = Files.size(file);
        boolean head = exchange.getRequestMethod().equals("HEAD");
        exchange.sendResponseHeaders(200, head ? -1 : size == 0 ? -1 : size);
        if (head || size == 0) return;
        try (OutputStream out = exchange.getResponseBody()) {
            Files.copy(file, out);
        }
    }
}
