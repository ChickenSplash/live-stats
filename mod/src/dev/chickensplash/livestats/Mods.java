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
import net.fabricmc.loader.api.FabricLoader;
import net.fabricmc.loader.api.ModContainer;
import net.fabricmc.loader.api.metadata.ModMetadata;
import net.fabricmc.loader.api.metadata.ModOrigin;
import net.fabricmc.loader.api.metadata.Person;

/**
 * The mods this server runs, for the site's Mods page: the jars in its mods folder, not the
 * libraries nested inside them (Fabric API alone has dozens) nor the game, Java and Fabric Loader
 * themselves. Read once at start, as mods only change with a restart. Each mod's icon is copied
 * out of its jar into the site's data folder (mods/&lt;id&gt;.png), so the mirror has them too.
 */
final class Mods {
    private static final Pattern ID = Pattern.compile("^[a-z0-9_.-]{1,64}$");
    private static final Pattern LINK = Pattern.compile("^https?://[^\\s/]+(/\\S*)?$");
    private static final int DESCRIPTION = 300;
    private static final int ICON_BYTES = 256 * 1024;

    private Mods() {}

    /** Every mod, by name, as the site shows them; icons written into iconDir. */
    static JsonArray list(Path iconDir) {
        List<ModContainer> mods = FabricLoader.getInstance().getAllMods().stream()
            .filter(mod -> mod.getContainingMod().isEmpty())
            .filter(mod -> !mod.getMetadata().getType().equals("builtin"))
            // Fabric Loader comes from a jar of its own, not as "builtin" like the game and Java.
            .filter(mod -> !mod.getMetadata().getId().equals("fabricloader"))
            .filter(mod -> mod.getOrigin().getKind() == ModOrigin.Kind.PATH)
            .filter(mod -> ID.matcher(mod.getMetadata().getId()).matches())
            .sorted(Comparator.comparing(mod -> mod.getMetadata().getName().toLowerCase()))
            .toList();
        Set<String> icons = new HashSet<>();
        JsonArray list = new JsonArray();
        for (ModContainer mod : mods) {
            ModMetadata meta = mod.getMetadata();
            JsonObject entry = new JsonObject();
            entry.addProperty("id", meta.getId());
            entry.addProperty("name", clean(meta.getName(), 60));
            entry.addProperty("version", clean(meta.getVersion().getFriendlyString(), 60));
            entry.addProperty("description", clean(meta.getDescription(), DESCRIPTION));
            JsonArray authors = new JsonArray();
            meta.getAuthors().stream().map(Person::getName).map(name -> clean(name, 60)).filter(name -> !name.isEmpty()).limit(5).forEach(authors::add);
            entry.add("authors", authors);
            link(meta).ifPresent(url -> entry.addProperty("url", url));
            entry.addProperty("environment", meta.getEnvironment().name().toLowerCase());
            if (copyIcon(mod, iconDir)) {
                entry.addProperty("icon", true);
                icons.add(meta.getId() + ".png");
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

    /** Its homepage, or failing that where its source is, if either is a web address. */
    private static Optional<String> link(ModMetadata meta) {
        for (String key : Arrays.asList("homepage", "sources")) {
            Optional<String> url = meta.getContact().get(key).map(String::trim).filter(u -> LINK.matcher(u).matches());
            if (url.isPresent()) return url;
        }
        return Optional.empty();
    }

    /** Copies the mod's icon out of its jar, rewriting it only when it has changed. */
    private static boolean copyIcon(ModContainer mod, Path dir) {
        String id = mod.getMetadata().getId();
        try {
            Optional<Path> source = mod.getMetadata().getIconPath(64).flatMap(mod::findPath).filter(Files::isRegularFile);
            if (source.isEmpty() || Files.size(source.get()) > ICON_BYTES) return false;
            byte[] bytes = Files.readAllBytes(source.get());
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
