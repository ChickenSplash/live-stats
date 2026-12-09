package dev.chickensplash.livestats;

import dev.chickensplash.livestats.site.Site;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;

/**
 * Where the mod's events go: a "snapshot" of every player first, then "join", "leave", "update",
 * "inventory", "mobs", "chat" and "signout" as they happen, and "perf" every second, each in
 * Server-Sent Events form. The website ({@link Site}) is the listener, in the same process.
 *
 * The server thread only ever drops strings into queues here, so a site that falls behind can't
 * hold the game up: it's cut off instead (its queue ends with {@link Site#END}) and joins again.
 */
final class Hub {
    private static final int MAX_LISTENERS = 8;
    /** A listener this far behind is cut off rather than waited for. */
    private static final int QUEUE_SIZE = 4096;

    private final Set<BlockingQueue<String>> listeners = new HashSet<>();
    private boolean stopped;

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
    }

    private static void close(BlockingQueue<String> queue) {
        queue.clear();
        queue.add(Site.END);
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
}
