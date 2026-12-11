package dev.chickensplash.livestats;

import java.io.IOException;
import java.util.List;

/**
 * The little the mod needs from its mod loader (Fabric or NeoForge), beyond the events each
 * loader's entry point passes on to {@link LiveStats}: which mods are installed.
 */
public interface Platform {
    /** The loader's name, for the log. */
    String name();

    /** Whether a mod with this id is installed. */
    boolean loaded(String id);

    /**
     * The mods the owner installed, for the site's Mods page: the jars in the mods folder, not
     * the libraries nested inside them, nor the game, Java or the loader itself.
     */
    List<Mod> mods();

    /** One installed mod, as its own metadata describes it. */
    record Mod(String id, String name, String version, String description, List<String> authors,
               List<String> links, String environment, Icon icon) {}

    /** A mod's icon, read from its jar only when asked for: null when it has none. */
    interface Icon {
        byte[] read() throws IOException;
    }
}
