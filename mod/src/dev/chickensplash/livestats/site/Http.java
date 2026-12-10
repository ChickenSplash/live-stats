package dev.chickensplash.livestats.site;

import com.google.gson.JsonElement;
import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPOutputStream;

/** Small helpers for answering with the JDK's own HTTP server, and the headers every answer carries. */
final class Http {
    private Http() {}

    /** The app's policy: nothing from anywhere else, nothing inline. */
    static final String APP_POLICY =
        "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
    /**
     * BlueMap's web app, which only this site may frame (the Map tab). It needs eval (it compiles
     * code with new Function) and inline styles, so its policy is looser.
     */
    static final String MAP_POLICY =
        "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-eval'; worker-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'none'";

    static void secure(HttpExchange exchange, String policy) {
        Headers h = exchange.getResponseHeaders();
        h.set("Content-Security-Policy", policy);
        h.set("X-Content-Type-Options", "nosniff");
        h.set("Referrer-Policy", "same-origin");
        // Only means something over HTTPS, which is how the site is reached through a tunnel.
        h.set("Strict-Transport-Security", "max-age=31536000");
    }

    static Map<String, String> query(HttpExchange exchange) {
        Map<String, String> query = new HashMap<>();
        String raw = exchange.getRequestURI().getRawQuery();
        if (raw == null) return query;
        for (String pair : raw.split("&")) {
            if (pair.isEmpty()) continue;
            int eq = pair.indexOf('=');
            String key = URLDecoder.decode(eq < 0 ? pair : pair.substring(0, eq), StandardCharsets.UTF_8);
            String value = eq < 0 ? "" : URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8);
            query.putIfAbsent(key, value);
        }
        return query;
    }

    /** A number from the query, the fallback if it's missing, or NaN if it isn't a number. */
    static double number(Map<String, String> query, String key, double fallback) {
        String value = query.get(key);
        if (value == null) return fallback;
        try {
            return Double.parseDouble(value);
        } catch (NumberFormatException e) {
            return Double.NaN;
        }
    }

    static boolean gzipOk(HttpExchange exchange) {
        String accept = exchange.getRequestHeaders().getFirst("Accept-Encoding");
        return accept != null && accept.contains("gzip");
    }

    /** Sends bytes as they are, gzipped on the way if they're text worth it and the browser takes it. */
    static void send(HttpExchange exchange, int status, String type, byte[] body, boolean compressible) throws IOException {
        Headers h = exchange.getResponseHeaders();
        h.set("Content-Type", type);
        if (compressible) h.add("Vary", "Accept-Encoding");
        if (compressible && body.length > 1024 && gzipOk(exchange)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(body.length / 4);
            try (GZIPOutputStream gz = new GZIPOutputStream(out)) {
                gz.write(body);
            }
            body = out.toByteArray();
            h.set("Content-Encoding", "gzip");
        }
        boolean head = exchange.getRequestMethod().equals("HEAD");
        exchange.sendResponseHeaders(status, head || status == 204 || status == 304 ? -1 : body.length);
        if (!head && status != 204 && status != 304) {
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(body);
            }
        }
        exchange.close();
    }

    static void json(HttpExchange exchange, int status, JsonElement body) throws IOException {
        json(exchange, status, body.toString());
    }

    static void json(HttpExchange exchange, int status, String body) throws IOException {
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        send(exchange, status, "application/json", body.getBytes(StandardCharsets.UTF_8), true);
    }

    static void error(HttpExchange exchange, int status, String message) throws IOException {
        json(exchange, status, Reply.error(status, message).json());
    }

    static void status(HttpExchange exchange, int status) throws IOException {
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, -1);
        exchange.close();
    }

    private static final Pattern COOKIE = Pattern.compile("(?:^|;\\s*)chat=([A-Za-z0-9_-]+)");

    static String chatCookie(HttpExchange exchange) {
        String cookie = exchange.getRequestHeaders().getFirst("Cookie");
        if (cookie == null) return null;
        Matcher m = COOKIE.matcher(cookie);
        return m.find() ? m.group(1) : null;
    }

    /**
     * The sign-in cookie (from /web), sent only with the chat's requests; changing the site's
     * settings is one of those too (/api/chat/settings), so the cookie needs no wider path.
     * Secure when the visitor came over HTTPS (a proxy in front says so with X-Forwarded-Proto):
     * browsers drop a Secure cookie that arrives over plain HTTP, so there it goes without, and
     * signing in still works, if less safely.
     */
    static void setChatCookie(HttpExchange exchange, String value, long ms) {
        String proto = exchange.getRequestHeaders().getFirst("X-Forwarded-Proto");
        boolean https = proto != null && proto.trim().equalsIgnoreCase("https");
        exchange.getResponseHeaders().add("Set-Cookie",
            "chat=" + value + "; Path=/api/chat; Max-Age=" + ms / 1000 + "; HttpOnly; " + (https ? "Secure; " : "") + "SameSite=Strict");
    }

    /** Who's asking: behind a Cloudflare tunnel every request comes from it, so the visitor is whoever it says. */
    static String visitor(HttpExchange exchange) {
        String cf = exchange.getRequestHeaders().getFirst("CF-Connecting-IP");
        if (cf != null) return cf;
        String real = exchange.getRequestHeaders().getFirst("X-Real-IP");
        if (real != null) return real;
        return exchange.getRemoteAddress().getAddress().getHostAddress();
    }

    /** Reads a request's body, at most limit bytes, or null if it's longer. */
    static String body(HttpExchange exchange, int limit) throws IOException {
        byte[] bytes = exchange.getRequestBody().readNBytes(limit + 1);
        return bytes.length > limit ? null : new String(bytes, StandardCharsets.UTF_8);
    }

    /** A few requests a second per visitor, with room for a burst: token buckets by visitor. */
    static final class Limiter {
        private record Bucket(double tokens, long at) {}

        private final double rate;
        private final double burst;
        private final Map<String, Bucket> buckets = new ConcurrentHashMap<>();

        Limiter(double perSecond, double burst) {
            this.rate = perSecond / 1000;
            this.burst = burst;
        }

        boolean allow(String who) {
            long now = System.currentTimeMillis();
            boolean[] ok = {false};
            buckets.compute(who, (key, had) -> {
                double tokens = had == null ? burst : Math.min(burst, had.tokens() + (now - had.at()) * rate);
                ok[0] = tokens >= 1;
                return new Bucket(ok[0] ? tokens - 1 : tokens, now);
            });
            if (buckets.size() > 10_000) buckets.entrySet().removeIf(e -> now - e.getValue().at() > 60_000);
            return ok[0];
        }
    }
}
