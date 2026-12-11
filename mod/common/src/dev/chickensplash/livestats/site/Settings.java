package dev.chickensplash.livestats.site;

import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * What the site calls itself, kept in {@code config/live-stats/site.json} and changed by hand or
 * by an operator on the site's Settings page. Every field is plain text, trimmed and capped; an
 * empty one leaves that part out (an empty address hides the copy button).
 *
 * Two lists go with them, for the Mods page: {@code needed}, the ids of the server's mods that
 * players need in their own game too (a mod's own files can't say: nearly all are marked for both
 * sides whether a client needs them or not), and {@code clientMods}, mods recommended for players'
 * own games, each { name, url, note }.
 */
public final class Settings {
    /** Each field, its default and its longest. */
    private record Field(String fallback, int max) {}

    private static final Map<String, Field> FIELDS = new LinkedHashMap<>();
    static {
        FIELDS.put("name", new Field("Minecraft", 24));
        FIELDS.put("tagline", new Field("Survival", 40));
        FIELDS.put("kicker", new Field("Survival server", 40));
        FIELDS.put("heading", new Field("Server stats", 40));
        FIELDS.put("address", new Field("", 100));
        FIELDS.put("description", new Field("Player statistics for a Minecraft server", 200));
        FIELDS.put("url", new Field("", 200));
    }

    private static final Pattern MOD_ID = Pattern.compile("^[a-z0-9_.-]{1,64}$");
    private static final Pattern LINK = Pattern.compile("https?://[^\\s/]+(/\\S*)?");
    private static final int MOST_NEEDED = 100;
    private static final int MOST_CLIENT_MODS = 30;

    private final Path file;
    private JsonObject values;

    Settings(Path file) {
        this.file = file;
        JsonObject saved = new JsonObject();
        try {
            if (Files.isRegularFile(file)) saved = JsonParser.parseString(Files.readString(file)).getAsJsonObject();
        } catch (IOException | RuntimeException e) {
            Site.LOG.warn("Ignoring {}: {}", file, e.toString());
        }
        values = clean(saved, null);
        if (!Files.isRegularFile(file)) {
            try {
                write(values);
            } catch (IOException e) {
                Site.LOG.warn("Could not write {}: {}", file, e.toString());
            }
        }
    }

    /** For the mirror: settings as the mod sent them, never written. */
    Settings(JsonObject values) {
        this.file = null;
        this.values = clean(values, null);
    }

    public synchronized JsonObject values() {
        return values.deepCopy();
    }

    /**
     * Takes the fields given, keeping the rest; anything else is ignored. Returns the new values,
     * or throws IllegalArgumentException with a reason the page can show.
     */
    synchronized JsonObject update(JsonObject changes) throws IOException {
        if (file == null) throw new IllegalStateException("read-only");
        JsonObject next = clean(changes, values);
        write(next);
        values = next;
        return values();
    }

    private static JsonObject clean(JsonObject given, JsonObject current) {
        JsonObject result = new JsonObject();
        FIELDS.forEach((key, field) -> {
            JsonElement value = given.get(key);
            String text;
            if (value != null && value.isJsonPrimitive()) {
                // No control characters, nor the game's § formatting codes.
                text = value.getAsString().replaceAll("§.?|\\p{Cc}", "").trim();
                if (key.equals("url") && !text.isEmpty() && !text.matches("https?://[^\\s/]+(/\\S*)?")) {
                    if (current != null) throw new IllegalArgumentException("Website address: a full address, such as https://stats.example.org");
                    text = "";
                }
                if (text.length() > field.max()) {
                    if (current != null) throw new IllegalArgumentException(key + ": at most " + field.max() + " characters");
                    text = text.substring(0, field.max());
                }
            } else {
                text = current != null ? current.get(key).getAsString() : field.fallback();
            }
            result.addProperty(key, text);
        });
        result.add("needed", needed(given.get("needed"), current));
        result.add("clientMods", clientMods(given.get("clientMods"), current));
        return result;
    }

    /** Text with no control characters nor § codes, trimmed; too long is an error when changing, cut when loading. */
    private static String text(JsonElement value, String label, int max, boolean changing) {
        String text = value != null && value.isJsonPrimitive() ? value.getAsString().replaceAll("§.?|\\p{Cc}", "").trim() : "";
        if (text.length() > max) {
            if (changing) throw new IllegalArgumentException(label + ": at most " + max + " characters");
            text = text.substring(0, max);
        }
        return text;
    }

    private static JsonArray needed(JsonElement given, JsonObject current) {
        if (given == null || !given.isJsonArray()) return current != null ? current.getAsJsonArray("needed").deepCopy() : new JsonArray();
        Set<String> seen = new HashSet<>();
        JsonArray result = new JsonArray();
        for (JsonElement e : given.getAsJsonArray()) {
            String id = e.isJsonPrimitive() ? e.getAsString() : "";
            if (MOD_ID.matcher(id).matches() && seen.add(id) && result.size() < MOST_NEEDED) result.add(id);
        }
        return result;
    }

    private static JsonArray clientMods(JsonElement given, JsonObject current) {
        if (given == null || !given.isJsonArray()) return current != null ? current.getAsJsonArray("clientMods").deepCopy() : new JsonArray();
        boolean changing = current != null;
        JsonArray list = given.getAsJsonArray();
        if (list.size() > MOST_CLIENT_MODS && changing) throw new IllegalArgumentException("At most " + MOST_CLIENT_MODS + " recommended mods");
        JsonArray result = new JsonArray();
        for (JsonElement e : list) {
            if (result.size() >= MOST_CLIENT_MODS) break;
            if (!e.isJsonObject()) continue;
            JsonObject mod = e.getAsJsonObject();
            String name = text(mod.get("name"), "A recommended mod's name", 60, changing);
            String url = text(mod.get("url"), "A recommended mod's link", 200, changing);
            String note = text(mod.get("note"), "A recommended mod's note", 200, changing);
            if (name.isEmpty()) {
                if (changing && !(url.isEmpty() && note.isEmpty())) throw new IllegalArgumentException("Every recommended mod needs a name");
                continue;
            }
            if (!url.isEmpty() && !LINK.matcher(url).matches()) {
                if (changing) throw new IllegalArgumentException(name + ": the link should be a full address, such as https://modrinth.com/mod/sodium");
                url = "";
            }
            JsonObject clean = new JsonObject();
            clean.addProperty("name", name);
            clean.addProperty("url", url);
            clean.addProperty("note", note);
            result.add(clean);
        }
        return result;
    }

    private void write(JsonObject values) throws IOException {
        Files.createDirectories(file.getParent());
        Path tmp = file.resolveSibling(file.getFileName() + ".tmp");
        Files.writeString(tmp, new GsonBuilder().setPrettyPrinting().create().toJson(values) + "\n");
        Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
}
