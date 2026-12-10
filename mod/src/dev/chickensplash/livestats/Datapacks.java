package dev.chickensplash.livestats;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.packs.PackMetadataResources;
import net.minecraft.server.packs.repository.Pack;
import net.minecraft.server.packs.repository.PackSource;
import net.minecraft.server.packs.resources.IoSupplier;

/**
 * The server's data packs, for the Mods page: every pack in the world's datapacks folder, enabled
 * or not, and any of the game's own optional packs that are switched on. Not the vanilla pack, nor
 * the ones mods bring with them (those are the mods). Listed at start and after each /reload or
 * /datapack change. Each pack's pack.png goes in the site's data folder (datapacks/&lt;key&gt;.png).
 */
final class Datapacks {
    private static final int DESCRIPTION = 300;
    private static final int ICON_BYTES = 256 * 1024;

    private Datapacks() {}

    /** On the server thread. */
    static JsonArray list(MinecraftServer server, Path iconDir) {
        Set<String> selected = new HashSet<>(server.getPackRepository().getSelectedIds());
        List<Pack> packs = server.getPackRepository().getAvailablePacks().stream()
            .filter(pack -> pack.getPackSource() == PackSource.WORLD
                || (selected.contains(pack.getId()) && !pack.getId().equals("vanilla")
                    && (pack.getPackSource() == PackSource.FEATURE || pack.getPackSource() == PackSource.BUILT_IN)))
            .sorted(Comparator.comparing((Pack pack) -> !selected.contains(pack.getId()))
                .thenComparing(pack -> pack.getTitle().getString().toLowerCase()))
            .toList();
        Set<String> icons = new HashSet<>();
        Set<String> keys = new HashSet<>();
        JsonArray list = new JsonArray();
        for (Pack pack : packs) {
            String key = key(pack.getId(), keys);
            JsonObject entry = new JsonObject();
            entry.addProperty("id", pack.getId());
            entry.addProperty("key", key);
            entry.addProperty("name", clean(name(pack), 60));
            entry.addProperty("description", clean(pack.getDescription().getString(), DESCRIPTION));
            entry.addProperty("enabled", selected.contains(pack.getId()));
            entry.addProperty("source", pack.getPackSource() == PackSource.WORLD ? "world" : "game");
            if (copyIcon(pack, iconDir.resolve(key + ".png"))) {
                entry.addProperty("icon", true);
                icons.add(key + ".png");
            }
            list.add(entry);
        }
        removeOthers(iconDir, icons);
        return list;
    }

    /** The folder or zip's name for the world's packs ("file/stb.zip" is "stb"), the game's title otherwise. */
    private static String name(Pack pack) {
        String id = pack.getId();
        if (pack.getPackSource() != PackSource.WORLD) return pack.getTitle().getString();
        String name = id.startsWith("file/") ? id.substring(5) : id;
        return name.endsWith(".zip") ? name.substring(0, name.length() - 4) : name;
    }

    /** A file name for its icon, unique among this list. */
    private static String key(String id, Set<String> taken) {
        String base = id.toLowerCase().replaceAll("[^a-z0-9_.-]", "_");
        if (base.length() > 60) base = base.substring(0, 60);
        String key = base;
        for (int n = 2; !taken.add(key); n++) key = base + "_" + n;
        return key;
    }

    private static String clean(String text, int max) {
        String cleaned = text == null ? "" : text.replaceAll("§.?|\\p{Cc}", " ").replaceAll("\\s+", " ").trim();
        return cleaned.length() > max ? cleaned.substring(0, max - 1).trim() + "…" : cleaned;
    }

    /** Copies pack.png out of the pack, rewriting it only when it has changed. */
    private static boolean copyIcon(Pack pack, Path target) {
        try (PackMetadataResources resources = pack.openMetadata()) {
            IoSupplier<InputStream> source = resources.getRootResource("pack.png");
            if (source == null) return false;
            byte[] bytes;
            try (InputStream in = source.get()) {
                bytes = in.readNBytes(ICON_BYTES + 1);
            }
            if (bytes.length > ICON_BYTES) return false;
            if (bytes.length < 8 || bytes[0] != (byte) 0x89 || bytes[1] != 'P' || bytes[2] != 'N' || bytes[3] != 'G') return false;
            if (Files.isRegularFile(target) && Arrays.equals(Files.readAllBytes(target), bytes)) return true;
            Files.createDirectories(target.getParent());
            Path tmp = target.resolveSibling(target.getFileName() + ".tmp");
            Files.write(tmp, bytes);
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            return true;
        } catch (IOException | RuntimeException e) {
            LiveStats.LOG.warn("No icon for data pack {} on the site: {}", pack.getId(), e.toString());
            return false;
        }
    }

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
