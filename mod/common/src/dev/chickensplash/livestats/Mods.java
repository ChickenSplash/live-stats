package dev.chickensplash.livestats;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * The mods this server runs, for the site's Mods page: the jars in its mods folder, not the
 * libraries nested inside them (Fabric API alone has dozens) nor the game, Java and the loader
 * themselves, which the {@link Platform} leaves out. Read once at start, as mods only change with a restart. Each mod's icon is copied
 * out of its jar into the site's data folder (mods/&lt;id&gt;.png), so the mirror has them too.
 */
final class Mods {
    private static final Pattern ID = Pattern.compile("^[a-z0-9_.-]{1,64}$");
    private static final Pattern LINK = Pattern.compile("^https?://[^\\s/]+(/\\S*)?$");
    private static final int DESCRIPTION = 300;
    private static final int ICON_BYTES = 256 * 1024;

    private Mods() {}

    /** Every mod, by name, as the site shows them; icons written into iconDir. */
    static JsonArray list(Platform platform, Path iconDir) {
        List<Platform.Mod> mods = platform.mods().stream()
            .filter(mod -> ID.matcher(mod.id()).matches())
            .sorted(Comparator.comparing(mod -> mod.name().toLowerCase()))
            .toList();
        Set<String> icons = new HashSet<>();
        JsonArray list = new JsonArray();
        for (Platform.Mod mod : mods) {
            JsonObject entry = new JsonObject();
            entry.addProperty("id", mod.id());
            entry.addProperty("name", clean(mod.name(), 60));
            entry.addProperty("version", clean(mod.version(), 60));
            entry.addProperty("description", clean(mod.description(), DESCRIPTION));
            JsonArray authors = new JsonArray();
            mod.authors().stream().map(name -> clean(name, 60)).filter(name -> !name.isEmpty()).limit(5).forEach(authors::add);
            entry.add("authors", authors);
            link(mod.links()).ifPresent(url -> entry.addProperty("url", url));
            entry.addProperty("environment", mod.environment());
            if (copyIcon(mod, iconDir)) {
                entry.addProperty("icon", true);
                icons.add(mod.id() + ".png");
            }
            list.add(entry);
        }
        removeOthers(iconDir, icons);
        return list;
    }

    /** No control characters nor the game's § codes, trimmed and capped. */
    private static String clean(String text, int max) {
        String cleaned = text == null ? "" : text.replaceAll("§.?|\\p{Cc}", " ").replaceAll("\\s+", " ").trim();
        return cleaned.length() > max ? cleaned.substring(0, max - 1).trim() + "…" : cleaned;
    }

    /** The first of its links (its homepage, then where its source is) that is a web address. */
    private static Optional<String> link(List<String> links) {
        return links.stream().filter(u -> u != null).map(String::trim).filter(u -> LINK.matcher(u).matches()).findFirst();
    }

    /** Copies the mod's icon out of its jar, rewriting it only when it has changed. */
    private static boolean copyIcon(Platform.Mod mod, Path dir) {
        String id = mod.id();
        try {
            byte[] bytes = mod.icon() == null ? null : mod.icon().read();
            if (bytes == null || bytes.length > ICON_BYTES) return false;
            // Only PNGs, which is all Fabric allows anyway.
            if (bytes.length < 8 || bytes[0] != (byte) 0x89 || bytes[1] != 'P' || bytes[2] != 'N' || bytes[3] != 'G') return false;
            Path target = dir.resolve(id + ".png");
            if (Files.isRegularFile(target) && Arrays.equals(Files.readAllBytes(target), bytes)) return true;
            Files.createDirectories(dir);
            Path tmp = dir.resolve(id + ".png.tmp");
            Files.write(tmp, bytes);
            Files.move(tmp, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
            return true;
        } catch (IOException | RuntimeException e) {
            LiveStats.LOG.warn("No icon for {} on the site: {}", id, e.toString());
            return false;
        }
    }

    /** Icons of mods no longer here. */
    private static void removeOthers(Path dir, Set<String> keep) {
        if (!Files.isDirectory(dir)) return;
        try (Stream<Path> files = Files.list(dir)) {
            for (Path file : files.toList()) {
                if (!keep.contains(file.getFileName().toString())) Files.deleteIfExists(file);
            }
        } catch (IOException e) {
            LiveStats.LOG.warn("Could not tidy {}: {}", dir, e.toString());
        }
    }
}
