package dev.chickensplash.livestats;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import dev.chickensplash.livestats.site.Reply;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import net.minecraft.ChatFormatting;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.network.chat.ChatType;
import net.minecraft.network.chat.ClickEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.HoverEvent;
import net.minecraft.network.chat.PlayerChatMessage;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.players.NameAndId;
import net.minecraft.server.players.PlayerList;
import org.slf4j.LoggerFactory;

/**
 * The chat, both ways. What everyone can see in game goes out as "chat" events: players' own
 * messages ({"kind": "chat", "uuid", "name", "text"}), and the server's lines (deaths, joins,
 * advancements, /say and /me) as {"kind": "game", "runs": [...]}, styled as {@link Texts} does.
 * Private messages never pass through here.
 *
 * Players can write from the site too. /web gives a player a one-time link that signs them in
 * there; the site trades its code for who they are ({@link #redeem}) and later passes on what they
 * write ({@link #say}), which shows in game as "[web] &lt;Name&gt; text" and goes out as a "web" event.
 * Both are checked against the server's own lists every time, so a ban, or being taken off the
 * whitelist, stops them at once. /web signout sends a "signout" event, which ends their sessions.
 *
 * Everything here runs on the server thread.
 */
final class Chat {
    /** The game's own limit for a chat message. */
    static final int MAX_LENGTH = 256;
    private static final long CODE_MILLIS = 5 * 60_000;
    private static final SecureRandom RANDOM = new SecureRandom();

    private record Pending(UUID uuid, String name, long expires) {}

    private final Consumer<String> publish;
    private final Function<UUID, String> nameOf;
    private final Map<String, Pending> codes = new HashMap<>();
    /** Where the website is, for /web's links: from its settings (site.json's url), or this machine. */
    private Supplier<String> site = () -> null;
    private MinecraftServer server;
    /** Set while a message from the site is going out, which the game would otherwise echo back as one of its own. */
    private boolean relaying;

    /** publish takes a whole event; nameOf gives the latest name the mod knows for someone, or null. */
    Chat(Consumer<String> publish, Function<UUID, String> nameOf) {
        this.publish = publish;
        this.nameOf = nameOf;
    }

    /** A player's chat message going out to everyone (from PlayerListMixin). */
    void chat(PlayerChatMessage message, ServerPlayer sender, ChatType.Bound params) {
        // /me comes through here as well as below: only plain chat is the player's own words.
        if (!params.chatType().is(ChatType.CHAT)) return;
        JsonObject json = new JsonObject();
        json.addProperty("kind", "chat");
        json.addProperty("uuid", sender.getUUID().toString());
        json.addProperty("name", sender.getGameProfile().name());
        json.addProperty("text", message.signedContent());
        send(json);
    }

    /** /say and /me, as the game words them (from PlayerListMixin). */
    void command(PlayerChatMessage message, ChatType.Bound params) {
        game(params.decorate(message.decoratedContent()));
    }

    /** What the game itself says: joins, deaths, advancements (from PlayerListMixin). */
    void system(Component message, boolean overlay) {
        // Overlays are the line above the hotbar, not chat.
        if (!overlay && !relaying) game(message);
    }

    /** /web and /web signout, registered by the loader's command event. */
    void register(CommandDispatcher<CommandSourceStack> dispatcher) {
        dispatcher.register(
            Commands.literal("web")
                .executes(command -> link(command.getSource()))
                .then(Commands.literal("signout").executes(command -> signOut(command.getSource()))));
    }

    void start(MinecraftServer server) {
        this.server = server;
    }

    private void game(Component message) {
        var runs = Texts.runs(message);
        if (runs.isEmpty()) return;
        JsonObject json = new JsonObject();
        json.addProperty("kind", "game");
        json.add("runs", runs);
        send(json);
    }

    private void send(JsonObject json) {
        publish.accept(Hub.event("chat", json.toString()));
    }

    /** /web: a link that signs the player in on the site, good once and for a few minutes. */
    private int link(CommandSourceStack source) throws CommandSyntaxException {
        ServerPlayer player = source.getPlayerOrException();
        long now = System.currentTimeMillis();
        codes.values().removeIf(pending -> pending.expires < now || pending.uuid.equals(player.getUUID()));
        byte[] bytes = new byte[18];
        RANDOM.nextBytes(bytes);
        String code = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        codes.put(code, new Pending(player.getUUID(), player.getGameProfile().name(), now + CODE_MILLIS));
        // After the #, so it never reaches a server log or another site.
        String url = siteUrl() + "/chat#link=" + code;
        Component button = Component.literal("Open the chat").withStyle(style -> style
            .withColor(ChatFormatting.GREEN)
            .withUnderlined(true)
            .withClickEvent(new ClickEvent.OpenUrl(URI.create(url)))
            .withHoverEvent(new HoverEvent.ShowText(Component.literal("Signs you in to chat on the stats site"))));
        source.sendSystemMessage(Component.literal("Chat from the stats site: ")
            .append(button)
            .append(Component.literal(" (only for you; works once, in the next 5 minutes)").withStyle(ChatFormatting.GRAY)));
        // A fresh install doesn't know its own public address yet: tell operators where to set it.
        String set = site.get();
        if ((set == null || set.isBlank()) && admin(player.getUUID())) {
            source.sendSystemMessage(Component.literal("The site's address isn't set, so this link assumes it's on this computer ("
                + siteUrl() + "). If you open the site at another address, change the start of the link to it, then set that"
                + " address as the Website address on the site's Settings page.")
                .withStyle(ChatFormatting.GOLD));
        }
        // A test server's fake players can't click, so there it goes in the log too.
        if (url.startsWith("http://localhost")) LoggerFactory.getLogger("live-stats").info("/web for {}: {}", player.getGameProfile().name(), url);
        return 1;
    }

    /** /web signout: ends every session the player has on the site. */
    private int signOut(CommandSourceStack source) throws CommandSyntaxException {
        ServerPlayer player = source.getPlayerOrException();
        codes.values().removeIf(pending -> pending.uuid.equals(player.getUUID()));
        JsonObject json = new JsonObject();
        json.addProperty("uuid", player.getUUID().toString());
        publish.accept(Hub.event("signout", json.toString()));
        source.sendSystemMessage(Component.literal("Signed you out of the stats site's chat, wherever you were signed in.").withStyle(ChatFormatting.GRAY));
        return 1;
    }

    /** {"code"} from the site: who the code was given to, once. */
    Reply redeem(JsonObject body) {
        String code = string(body, "code");
        Pending pending = code == null ? null : codes.remove(code);
        if (pending == null || pending.expires < System.currentTimeMillis()) {
            return Reply.error(404, "That link has expired or was already used. Type /web in game for a new one.");
        }
        if (!allowed(pending.uuid, pending.name)) return Reply.error(403, "You're not allowed on the server.");
        JsonObject json = new JsonObject();
        json.addProperty("uuid", pending.uuid.toString());
        json.addProperty("name", pending.name);
        return new Reply(200, json.toString());
    }

    /** {"uuid", "text"} from the site: a message to everyone in game. */
    Reply say(JsonObject body) {
        UUID uuid;
        try {
            uuid = UUID.fromString(string(body, "uuid"));
        } catch (RuntimeException e) {
            return Reply.error(400, "uuid and text");
        }
        String text = clean(string(body, "text"));
        String name = nameOf.apply(uuid);
        if (text == null || text.isEmpty()) return Reply.error(400, "uuid and text");
        if (name == null || !allowed(uuid, name)) return Reply.error(403, "You're not allowed on the server.");

        Component line = Component.literal("[web] ").withStyle(style -> style
                .withColor(ChatFormatting.GRAY)
                .withHoverEvent(new HoverEvent.ShowText(Component.literal("Sent from the stats site"))))
            .append(Component.literal("<" + name + "> " + text).withStyle(ChatFormatting.WHITE));
        relaying = true;
        try {
            server.getPlayerList().broadcastSystemMessage(line, false);
        } finally {
            relaying = false;
        }
        JsonObject json = new JsonObject();
        json.addProperty("kind", "web");
        json.addProperty("uuid", uuid.toString());
        json.addProperty("name", name);
        json.addProperty("text", text);
        send(json);
        return new Reply(200, "{}");
    }

    void siteUrl(Supplier<String> site) {
        this.site = site;
    }

    private String siteUrl() {
        String url = site.get();
        if (url == null || url.isBlank()) url = "http://localhost:" + LiveStats.port();
        return url.strip().replaceFirst("/+$", "");
    }

    /** Whether someone may change the site's settings: an operator, by the name the mod knows them by. */
    boolean admin(UUID uuid) {
        String name = nameOf.apply(uuid);
        return name != null && server.getPlayerList().isOp(new NameAndId(uuid, name));
    }

    /** Not banned, and on the whitelist if the server has one on. */
    private boolean allowed(UUID uuid, String name) {
        NameAndId who = new NameAndId(uuid, name);
        PlayerList list = server.getPlayerList();
        return !list.getBans().isBanned(who) && (!list.isUsingWhitelist() || list.isWhiteListed(who));
    }

    /** One line of plain text: no control characters or the game's § formatting codes, and not too long. */
    static String clean(String text) {
        if (text == null) return null;
        String plain = text.replaceAll("§.?|\\p{Cntrl}", "").strip();
        return plain.length() > MAX_LENGTH ? plain.substring(0, MAX_LENGTH) : plain;
    }

    private static String string(JsonObject body, String key) {
        JsonElement value = body.get(key);
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString() ? value.getAsString() : null;
    }

    /**
     * What a mirror of the site must show to take copies (/api/mirror): LIVE_STATS_SECRET if set,
     * else the contents of config/live-stats.secret, made on first start and readable only by the
     * server's user.
     */
    static String secret(MinecraftServer server) throws IOException {
        String set = System.getenv("LIVE_STATS_SECRET");
        if (set != null && !set.isBlank()) return set.strip();
        Path file = server.getFile("config/live-stats.secret");
        if (Files.isRegularFile(file)) {
            String saved = Files.readString(file).strip();
            if (!saved.isEmpty()) return saved;
        }
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String secret = HexFormat.of().formatHex(bytes);
        Files.createDirectories(file.getParent());
        Files.writeString(file, secret + "\n");
        try {
            Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------"));
        } catch (UnsupportedOperationException e) {
            // Not a POSIX filesystem.
        }
        return secret;
    }
}
