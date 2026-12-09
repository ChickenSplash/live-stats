package dev.chickensplash.livestats.site;

import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * What the site calls itself, kept in {@code config/live-stats/site.json} and changed by hand or
 * by an operator on the site's Settings page. Every field is plain text, trimmed and capped; an
 * empty one leaves that part out (an empty address hides the copy button).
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
        return result;
    }

    private void write(JsonObject values) throws IOException {
        Files.createDirectories(file.getParent());
        Path tmp = file.resolveSibling(file.getFileName() + ".tmp");
        Files.writeString(tmp, new GsonBuilder().setPrettyPrinting().create().toJson(values) + "\n");
        Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
}
