package dev.chickensplash.livestats;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.Objects;
import java.util.Optional;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.Style;

/** The game's styled text as JSON the site can draw: tooltips, death messages and the like. */
final class Texts {
    private Texts() {}

    /** A line of text as runs of one style each: {"text", "colour" if any, "italic" if so}. */
    static JsonArray runs(Component component) {
        JsonArray runs = new JsonArray();
        component.visitUnbounded((style, text) -> {
            if (text.isEmpty()) return Optional.empty();
            String colour = style.getColor() == null ? null : String.format("#%06x", style.getColor().getValue() & 0xFFFFFF);
            JsonObject last = runs.isEmpty() ? null : runs.get(runs.size() - 1).getAsJsonObject();
            if (last != null && same(last, colour, style)) {
                last.addProperty("text", last.get("text").getAsString() + text);
                return Optional.empty();
            }
            JsonObject run = new JsonObject();
            run.addProperty("text", text);
            if (colour != null) run.addProperty("colour", colour);
            if (style.isItalic()) run.addProperty("italic", true);
            runs.add(run);
            return Optional.empty();
        }, Style.EMPTY);
        return runs;
    }

    private static boolean same(JsonObject run, String colour, Style style) {
        String before = run.has("colour") ? run.get("colour").getAsString() : null;
        return Objects.equals(before, colour) && run.has("italic") == style.isItalic();
    }
}
