package dev.chickensplash.livestats;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * The HTTP side. GET /events is a Server-Sent Events stream: a "snapshot" of everyone online, then
 * "join", "leave" and "update" events as they happen. GET /stats is the latest snapshot as plain
 * JSON, for looking at with curl.
 *
 * The server thread only ever drops strings into queues here. Each listener has its own thread
 * writing its queue out, so a slow or dead connection can't hold the game up.
 */
final class Hub {
    private static final int MAX_LISTENERS = 50;
    /** A listener this far behind (about a minute of updates) is cut off rather than waited for. */
    private static final int QUEUE_SIZE = 128;
    private static final int KEEP_ALIVE_SECONDS = 15;
    private static final String CLOSE = new String("close");
    private static final byte[] KEEP_ALIVE = ": keep-alive\n\n".getBytes(StandardCharsets.UTF_8);

    private final HttpServer server;
    private final Set<BlockingQueue<String>> listeners = new HashSet<>();
    private String snapshot = "{\"players\":[]}";
    private boolean stopped;

    private Hub(HttpServer server) {
        this.server = server;
    }

    static Hub start(int port) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        Hub hub = new Hub(server);
        server.createContext("/events", hub::events);
        server.createContext("/stats", hub::stats);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.start();
        return hub;
    }

    static String event(String name, String json) {
        return "event: " + name + "\ndata: " + json + "\n\n";
    }

    /** Called from the server thread: never blocks. */
    synchronized void publish(String snapshot, List<String> events) {
        this.snapshot = snapshot;
        for (Iterator<BlockingQueue<String>> it = listeners.iterator(); it.hasNext(); ) {
            BlockingQueue<String> queue = it.next();
            for (String event : events) {
                if (queue.offer(event)) continue;
                close(queue);
                it.remove();
                break;
            }
        }
    }

    synchronized void stop() {
        stopped = true;
        listeners.forEach(Hub::close);
        listeners.clear();
        server.stop(1);
    }

    private static void close(BlockingQueue<String> queue) {
        queue.clear();
        queue.add(CLOSE);
    }

    /** Joins the stream with the current snapshot first, so nothing published after it is missed. */
    private synchronized BlockingQueue<String> listen() {
        if (stopped || listeners.size() >= MAX_LISTENERS) return null;
        BlockingQueue<String> queue = new ArrayBlockingQueue<>(QUEUE_SIZE);
        queue.add(event("snapshot", snapshot));
        listeners.add(queue);
        return queue;
    }

    private synchronized void forget(BlockingQueue<String> queue) {
        listeners.remove(queue);
    }

    private synchronized String snapshot() {
        return snapshot;
    }

    private void events(HttpExchange exchange) throws IOException {
        if (!allowed(exchange, "/events")) return;
        BlockingQueue<String> queue = listen();
        if (queue == null) {
            respond(exchange, 503, "text/plain", "Too many listeners\n");
            return;
        }
        try (exchange) {
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.getResponseHeaders().set("Cache-Control", "no-store");
            // Tells nginx to pass each event on as it arrives.
            exchange.getResponseHeaders().set("X-Accel-Buffering", "no");
            exchange.sendResponseHeaders(200, 0);
            OutputStream out = exchange.getResponseBody();
            while (true) {
                String event = queue.poll(KEEP_ALIVE_SECONDS, TimeUnit.SECONDS);
                if (event == CLOSE) break;
                out.write(event == null ? KEEP_ALIVE : event.getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
        } catch (IOException e) {
            // The listener went away.
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } finally {
            forget(queue);
        }
    }

    private void stats(HttpExchange exchange) throws IOException {
        if (allowed(exchange, "/stats")) respond(exchange, 200, "application/json", snapshot());
    }

    private static boolean allowed(HttpExchange exchange, String path) throws IOException {
        if (!exchange.getRequestURI().getPath().equals(path)) {
            respond(exchange, 404, "text/plain", "Not found\n");
            return false;
        }
        if (!exchange.getRequestMethod().equals("GET")) {
            respond(exchange, 405, "text/plain", "GET only\n");
            return false;
        }
        return true;
    }

    private static void respond(HttpExchange exchange, int status, String type, String body) throws IOException {
        try (exchange) {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", type);
            exchange.getResponseHeaders().set("Cache-Control", "no-store");
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
        }
    }
}
