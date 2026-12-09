package dev.chickensplash.livestats.site;

import com.google.gson.JsonObject;

/** What the game answers the site: a status and a JSON body, an error as { error } in words for the page. */
public record Reply(int status, String json) {
    public static Reply error(int status, String message) {
        JsonObject json = new JsonObject();
        json.addProperty("error", message);
        return new Reply(status, json.toString());
    }
}
