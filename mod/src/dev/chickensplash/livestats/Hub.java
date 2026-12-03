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
import java.util.function.Supplier;

/**
 * The HTTP side. GET /events is a Server-Sent Events stream: a "snapshot" of every player, then
 * "join", "leave", "update" and "inventory" events as they happen, and a "perf" event every second. GET
 * /stats is a snapshot as plain JSON, for looking at with curl.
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
    private final Supplier<BlockingQueue<String>> join;
    private final Supplier<String> snapshot;
    private boolean stopped;

    private Hub(HttpServer server, Supplier<BlockingQueue<String>> join, Supplier<String> snapshot) {
        this.server = server;
        this.join = join;
        this.snapshot = snapshot;
    }

    /**
     * join and snapshot are asked from HTTP threads and answer from the server thread (or with
     * null if it can't): join by calling {@link #listen} there with a snapshot event.
     */
    static Hub start(int port, Supplier<BlockingQueue<String>> join, Supplier<String> snapshot) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        Hub hub = new Hub(server, join, snapshot);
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
    synchronized void publish(List<String> events) {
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

    /**
     * Joins the stream, with a snapshot first. Called on the server thread, like publish, so
     * the snapshot and what follows it line up exactly.
     */
    synchronized BlockingQueue<String> listen(String snapshot) {
        if (stopped || listeners.size() >= MAX_LISTENERS) return null;
        BlockingQueue<String> queue = new ArrayBlockingQueue<>(QUEUE_SIZE);
        queue.add(snapshot);
        listeners.add(queue);
        return queue;
    }

    private synchronized void forget(BlockingQueue<String> queue) {
        listeners.remove(queue);
    }

    private void events(HttpExchange exchange) throws IOException {
        if (!allowed(exchange, "/events")) return;
        BlockingQueue<String> queue = join.get();
        if (queue == null) {
            respond(exchange, 503, "text/plain", "Too many listeners, or the server is busy or stopping\n");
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
        if (!allowed(exchange, "/stats")) return;
        String json = snapshot.get();
        if (json == null) respond(exchange, 503, "text/plain", "The server is busy or stopping\n");
        else respond(exchange, 200, "application/json", json);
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
