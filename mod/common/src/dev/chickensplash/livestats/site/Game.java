package dev.chickensplash.livestats.site;

import com.google.gson.JsonObject;
import java.util.concurrent.BlockingQueue;

/**
 * What the site needs from the Minecraft server it runs in. Nothing in this package touches the
 * game itself, so the same site also runs on its own as the read-only {@link Mirror}, with no game.
 * Every method may be called from any thread, and answers null (or false) when the server is too
 * busy or stopping.
 */
public interface Game {
    /**
     * Joins the mod's stream: a queue of events in Server-Sent Events form, a "snapshot" first,
     * ending with {@link Site#END} when the mod stops or drops the site for falling behind.
     */
    BlockingQueue<String> listen();

    /** Trades a /web link's code ({ code }) for who it was given to ({ uuid, name }). */
    Reply link(JsonObject body);

    /** Says something in game for a signed-in player ({ uuid, text }). */
    Reply say(JsonObject body);

    /** Whether this player may change the site's settings: an operator on the server. */
    boolean admin(String uuid);
}
