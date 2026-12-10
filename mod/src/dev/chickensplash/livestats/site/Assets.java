package dev.chickensplash.livestats.site;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * What the site shows beside the statistics, built into one folder served at /data/:
 * <pre>
 *   assets.json       the game's name for every statistic, item, block and mob, and which have an icon
 *   icons/&lt;kind&gt;/...  item, block and spawn egg icons
 *   skins/&lt;uuid&gt;.png  player skins from Mojang, refreshed once a day
 *   sounds/click.ogg  the game's button click, which the site plays on a click
 * </pre>
 * Names come from the server's own language file. Icons are optional, best first: the game's own
 * rendering of every item, exported by this same mod in a game client (pause menu, Export icons)
 * and copied into config/live-stats/icons; otherwise flat textures from a Minecraft client jar
 * if the owner put one in config/live-stats/client.jar (never BlueMap's); otherwise none, and the page makes do. Rebuilt
 * whenever any of those change.
 */
public final class Assets {
    /** Changes whenever this class changes how it picks icons, so a new version rebuilds. */
    private static final String VERSION = "3";
    private static final long SKIN_MAX_AGE = 24L * 3_600_000;
    /** Exports from before icon-export 1.0.3 could have icons in each other's places. */
    private static final int[] TRUSTED_EXPORTER = {1, 0, 3};

    private final Path out;
    private final Supplier<InputStream> lang;
    /** Where an icon export may be copied to; the newest one there is used ({@link #pickExport}). */
    private final List<Path> exports;
    private volatile Path export;
    private final Supplier<Path> texturesJar;
    private final Supplier<Collection<String>> players;
    private final Collection<String> items;
    private final ScheduledExecutorService worker =
        Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("live-stats-assets").factory());
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NORMAL).build();

    /**
     * out: the folder to build into. lang: the game's en_us.json. export: where an icon export is
     * copied to. texturesJar: a client jar for flat textures, or null. players: every uuid, for skins.
     * items: every item the server has ("minecraft:stone"), to tell when the export lacks some.
     */
    public Assets(Path out, Supplier<InputStream> lang, List<Path> exports, Supplier<Path> texturesJar, Supplier<Collection<String>> players,
                  Collection<String> items) {
        this.out = out;
        this.lang = lang;
        this.exports = List.copyOf(exports);
        this.export = this.exports.get(0);
        this.texturesJar = texturesJar;
        this.players = players;
        this.items = List.copyOf(items);
    }

    public Path folder() {
        return out;
    }

    /**
     * Builds now and every ten minutes, in the background, and within about half a minute of a
     * new icon export being copied in: a cheap look every 15 seconds, rebuilding once the export
     * folders have stopped changing (so a copy still under way isn't used half done).
     */
    public void start() {
        worker.scheduleWithFixedDelay(this::refresh, 0, 10, TimeUnit.MINUTES);
        worker.scheduleWithFixedDelay(this::watchExports, 15, 15, TimeUnit.SECONDS);
    }

    private String seenExports = null;
    private String lastLook = null;

    private void watchExports() {
        String now = exportsSignature();
        if (seenExports == null) {
            seenExports = now;
            lastLook = now;
            return;
        }
        boolean settled = now.equals(lastLook);
        lastLook = now;
        if (settled && !now.equals(seenExports)) {
            seenExports = now;
            Site.LOG.info("A new icon export was copied in: rebuilding the site's icons");
            refresh();
        }
    }

    /** What the export folders hold, roughly: each one's index.json stamp and how many files. */
    private String exportsSignature() {
        StringBuilder out = new StringBuilder();
        for (Path dir : exports) {
            out.append(dir.getFileName()).append(':');
            try (var files = Files.walk(dir)) {
                out.append(files.count());
            } catch (IOException | RuntimeException e) {
                out.append('-');
            }
            try {
                out.append('@').append(Files.getLastModifiedTime(dir.resolve("index.json")).toMillis());
            } catch (IOException e) {
                out.append("@-");
            }
            out.append(';');
        }
        return out.toString();
    }

    public void stop() {
        worker.shutdownNow();
    }

    private void refresh() {
        export = pickExport();
        try {
            build();
        } catch (IOException | RuntimeException e) {
            Site.LOG.warn("Could not build the site's names and icons: {}", e.toString());
        }
        try {
            copyClick();
            skins();
        } catch (IOException | RuntimeException e) {
            Site.LOG.warn("Could not fetch skins: {}", e.toString());
        }
    }

    // ---- Names and icons ----

    /**
     * The newest export among the places it may be (by when it was made), else the first place.
     * So the folder can be copied as the game names it (live-stats-icons) or as icons, the name
     * before 3.2.3, with nothing to rename.
     */
    private Path pickExport() {
        Path best = exports.get(0);
        String newest = "";
        for (Path dir : exports) {
            try {
                JsonObject index = JsonParser.parseString(Files.readString(dir.resolve("index.json"))).getAsJsonObject();
                String made = index.get("exported").getAsString();
                if (made.compareTo(newest) > 0) {
                    newest = made;
                    best = dir;
                }
            } catch (IOException | RuntimeException e) {
                // Not an export.
            }
        }
        return best;
    }

    /** The icon export, if there is one to trust: when it was made, or null. */
    private String exported() {
        Path index = export.resolve("index.json");
        if (!Files.isRegularFile(index)) return null;
        try {
            JsonObject json = JsonParser.parseString(Files.readString(index)).getAsJsonObject();
            String[] parts = json.get("exporter").getAsString().split("\\.");
            for (int i = 0; i < TRUSTED_EXPORTER.length; i++) {
                int n = i < parts.length ? Integer.parseInt(parts[i].replaceAll("\\D.*", "")) : 0;
                if (n > TRUSTED_EXPORTER[i]) break;
                if (n < TRUSTED_EXPORTER[i]) {
                    Site.LOG.warn("Not using the icon export in {}: made before icon-export 1.0.3", export);
                    return null;
                }
            }
            return json.get("exported").getAsString();
        } catch (IOException | RuntimeException e) {
            Site.LOG.warn("Not using the icon export in {}: {}", export, e.toString());
            return null;
        }
    }

    private void build() throws IOException {
        Path jarPath = texturesJar == null ? null : texturesJar.get();
        String rendered = exported();
        JsonObject made = new JsonObject();
        made.addProperty("name", jarPath == null ? "none" : jarPath.getFileName().toString());
        made.addProperty("modified", jarPath == null ? 0 : Files.getLastModifiedTime(jarPath).toMillis());
        made.addProperty("script", VERSION);
        if (rendered == null) made.add("rendered", null);
        else made.addProperty("rendered", rendered);
        made.addProperty("items", items.size());

        Path assetsFile = out.resolve("assets.json");
        if (Files.isRegularFile(assetsFile)) {
            try {
                JsonElement before = JsonParser.parseString(Files.readString(assetsFile)).getAsJsonObject().get("jar");
                if (made.equals(before)) return;
            } catch (RuntimeException e) {
                // Rebuild it.
            }
        }

        JsonObject labels = labels();
        Path icons = out.resolve("icons");
        Path building = out.resolve("icons.tmp");
        Backup.delete(building);
        Files.createDirectories(building);
        JsonObject listed = new JsonObject();
        JsonObject renderedList = new JsonObject();
        try (ZipFile jar = jarPath == null ? null : new ZipFile(jarPath.toFile())) {
            for (String kind : List.of("item", "entity")) {
                JsonArray have = new JsonArray();
                JsonArray haveRendered = new JsonArray();
                for (String id : labels.getAsJsonObject(kind).keySet()) {
                    String ns = id.substring(0, id.indexOf(':'));
                    String path = id.substring(id.indexOf(':') + 1);
                    List<String> names = kind.equals("entity") ? List.of(path + "_spawn_egg") : with(path, lookalikes(path, 0));
                    Path target = building.resolve(kind).resolve(ns).resolve(path + ".png");
                    boolean found = false;
                    // A rendered lookalike (carrots → carrot) beats a flat texture of the name itself.
                    if (rendered != null) {
                        for (String name : names) {
                            Path source = export.resolve(ns).resolve(name + ".png");
                            if (Files.isRegularFile(source)) {
                                Files.createDirectories(target.getParent());
                                Files.copy(source, target);
                                found = true;
                                haveRendered.add(id);
                                break;
                            }
                        }
                    }
                    if (!found && jar != null) found = fromJar(jar, ns, kind, path, names, target);
                    if (found) have.add(id);
                }
                listed.add(kind, have);
                renderedList.add(kind, haveRendered);
            }
        }
        Backup.delete(icons);
        if (Files.exists(building)) Files.move(building, icons);
        JsonObject assets = new JsonObject();
        assets.add("jar", made);
        assets.add("labels", labels);
        assets.add("icons", listed);
        assets.add("rendered", renderedList);
        assets.add("missing", missing(rendered));
        write(assetsFile, assets.toString().getBytes(StandardCharsets.UTF_8));
        Site.LOG.info("Site names and icons: {} item and {} mob icons ({} and {} rendered)",
            listed.getAsJsonArray("item").size(), listed.getAsJsonArray("entity").size(),
            renderedList.getAsJsonArray("item").size(), renderedList.getAsJsonArray("entity").size());
    }

    /**
     * The server's items the export has no icon for: new since it was made (a Minecraft update, a
     * new mod), so it wants doing again. An export that lists what it tried (from live-stats
     * 3.2.2) is checked against that, so an item it couldn't draw doesn't count; an older one by
     * its files. Empty with no export: the page says so in other words.
     */
    private JsonArray missing(String rendered) {
        JsonArray missing = new JsonArray();
        if (rendered == null) return missing;
        Set<String> tried = null;
        try {
            JsonObject index = JsonParser.parseString(Files.readString(export.resolve("index.json"))).getAsJsonObject();
            if (index.has("items") && index.get("items").isJsonArray()) {
                tried = new HashSet<>();
                for (JsonElement id : index.getAsJsonArray("items")) tried.add(id.getAsString());
            }
        } catch (IOException | RuntimeException e) {
            // Checked by its files instead.
        }
        for (String id : items) {
            int colon = id.indexOf(':');
            boolean have = tried != null
                ? tried.contains(id)
                : Files.isRegularFile(export.resolve(id.substring(0, colon)).resolve(id.substring(colon + 1) + ".png"));
            if (!have) missing.add(id);
        }
        if (!missing.isEmpty()) Site.LOG.info("The icon export has no icon for {} of the server's items, such as {}", missing.size(), missing.get(0).getAsString());
        return missing;
    }

    private static List<String> with(String first, List<String> rest) {
        List<String> all = new ArrayList<>();
        all.add(first);
        all.addAll(rest);
        return all;
    }

    /** Animated and growing things only have numbered frames or stages: the first stands in for them. */
    private static final List<String> FIRST_FRAME = List.of("_0", "_00", "_stage0", "_still");

    private static boolean fromJar(ZipFile jar, String ns, String kind, String path, List<String> names, Path target) throws IOException {
        String textures = "assets/" + ns + "/textures/";
        List<String> candidates = new ArrayList<>();
        if (kind.equals("entity")) {
            candidates.add(textures + "item/" + path + "_spawn_egg.png");
        } else {
            for (String name : names) {
                candidates.add(textures + "item/" + name + ".png");
                candidates.add(textures + "block/" + name + ".png");
                // Blocks with no texture of their own name: use a face (grass block, furnace...).
                for (String face : List.of("front", "side", "top")) candidates.add(textures + "block/" + name + "_" + face + ".png");
                for (String frame : FIRST_FRAME) {
                    candidates.add(textures + "item/" + name + frame + ".png");
                    candidates.add(textures + "block/" + name + frame + ".png");
                }
            }
        }
        for (String candidate : candidates) {
            ZipEntry entry = jar.getEntry(candidate);
            if (entry == null) continue;
            byte[] png;
            try (InputStream in = jar.getInputStream(entry)) {
                png = in.readAllBytes();
            }
            // Item and block textures are 16 wide (taller for animation strips). Wider ones are
            // sheets wrapped round a 3D model (the straw bed, shelves): no use as an icon.
            if (png.length < 24 || ((png[16] & 0xff) << 24 | (png[17] & 0xff) << 16 | (png[18] & 0xff) << 8 | (png[19] & 0xff)) > 16) continue;
            Files.createDirectories(target.getParent());
            Files.write(target, png);
            return true;
        }
        return false;
    }

    /**
     * The game's own names, by the kind of thing a statistic counts. Items and blocks share a
     * kind, the item's name winning. Longer keys (potion effects, banner patterns) aren't names.
     */
    private JsonObject labels() throws IOException {
        JsonObject lang;
        try (InputStream in = this.lang.get()) {
            if (in == null) throw new IOException("no language file");
            lang = JsonParser.parseString(new String(in.readAllBytes(), StandardCharsets.UTF_8)).getAsJsonObject();
        }
        JsonObject labels = new JsonObject();
        for (String kind : List.of("stat", "entity", "item")) labels.add(kind, new JsonObject());
        String[][] kinds = {{"stat", "stat"}, {"entity", "entity"}, {"block", "item"}, {"item", "item"}};
        for (String[] k : kinds) {
            Pattern id = Pattern.compile("^" + k[0] + "\\.([a-z0-9_]+)\\.([a-z0-9_/]+)$");
            for (Map.Entry<String, JsonElement> e : lang.entrySet()) {
                Matcher m = id.matcher(e.getKey());
                if (m.matches()) labels.getAsJsonObject(k[1]).add(m.group(1) + ":" + m.group(2), e.getValue());
            }
        }
        return labels;
    }

    // Beds, chests, banners, shields, heads and decorated pots are drawn in code, so they have no
    // texture of their own: those only come from a rendered export.
    private static final Map<String, String> LOOKS_LIKE = new LinkedHashMap<>();
    static {
        String[] pairs = {
            "carrots", "carrot", "potatoes", "potato", "beetroots", "beetroot", "cocoa", "cocoa_beans",
            "sweet_berry_bush", "sweet_berries", "redstone_wire", "redstone", "water_cauldron", "cauldron",
            "lava_cauldron", "cauldron", "powder_snow_cauldron", "cauldron", "bamboo_sapling", "bamboo",
            "magma_block", "magma", "moss_carpet", "moss_block", "compass", "compass_00", "lodestone_compass", "compass",
            // Placed forms whose item is what people know them by.
            "kelp_plant", "kelp", "tall_seagrass", "seagrass", "cave_vines", "glow_berries", "cave_vines_plant", "glow_berries",
            "twisting_vines_plant", "twisting_vines", "weeping_vines_plant", "weeping_vines", "big_dripleaf_stem", "big_dripleaf",
            "melon_stem", "melon_seeds", "attached_melon_stem", "melon_seeds", "pumpkin_stem", "pumpkin_seeds",
            "attached_pumpkin_stem", "pumpkin_seeds", "pitcher_crop", "pitcher_pod", "torchflower_crop", "torchflower_seeds",
            "potted_azalea_bush", "azalea", "potted_flowering_azalea_bush", "flowering_azalea", "tripwire", "string",
            "frosted_ice", "ice", "lava", "lava_bucket", "powder_snow", "powder_snow_bucket", "clock", "clock_00",
            "crossbow", "crossbow_standby", "heavy_weighted_pressure_plate", "iron_block", "light_weighted_pressure_plate", "gold_block",
            // Blocks whose texture goes by another name.
            "snow_block", "snow", "smooth_quartz", "quartz_block_bottom", "smooth_sandstone", "sandstone_top",
            "smooth_red_sandstone", "red_sandstone_top", "purpur", "purpur_block", "petrified_oak", "oak_planks",
            "sticky_piston", "piston_top_sticky", "dried_kelp_block", "dried_kelp", "dried_ghast", "dried_ghast_hydration_3_north",
            "trial_spawner", "trial_spawner_side_inactive", "test_block", "test_block_start",
            // The water texture is grey until the game tints it: the bucket is recognisable.
            "water", "water_bucket", "bubble_column", "water_bucket", "chain", "iron_chain", "grass", "short_grass",
            // Items renamed over the years, whose old names the game still has labels for.
            "sign", "oak_sign", "scute", "turtle_scute", "harness", "white_harness",
            "smithing_template", "netherite_upgrade_smithing_template", "enchanted_golden_apple", "golden_apple", "tipped_arrow", "arrow",
        };
        for (int i = 0; i < pairs.length; i += 2) LOOKS_LIKE.put(pairs[i], pairs[i + 1]);
    }

    private static final Pattern SHAPE = Pattern.compile("^(.+?)_(slab|stairs|fence_gate|fence|wall|pressure_plate|button)$");
    private static final Pattern SHARD = Pattern.compile("^(.+)_pottery_shard$");
    private static final Pattern OLD_SHARD = Pattern.compile("^pottery_shard_(.+)$");

    /**
     * Other names to borrow an icon from: crops and other placed forms, wall-mounted variants,
     * shapes cut from a material (oak_slab → oak_planks), waxed copper, potted plants, carpets.
     * Each name found is looked up again, so waxed cut copper stairs end up at cut copper.
     */
    static List<String> lookalikes(String path, int depth) {
        List<String> names = new ArrayList<>();
        if (LOOKS_LIKE.containsKey(path)) names.add(LOOKS_LIKE.get(path));
        for (String prefix : List.of("infested_", "waxed_", "potted_")) if (path.startsWith(prefix)) names.add(path.substring(prefix.length()));
        if (Pattern.compile("(^|_)wall_").matcher(path).find()) names.add(path.replaceFirst("(^|_)wall_", "$1"));
        if (path.endsWith("_wood")) names.add(path.replaceFirst("_wood$", "_log"));
        if (path.endsWith("hyphae")) names.add(path.replaceFirst("hyphae$", "stem"));
        if (path.endsWith("_carpet")) names.add(path.replaceFirst("_carpet$", "_wool"));
        if (path.endsWith("candle_cake")) names.add("cake");
        if (path.endsWith("_map")) names.add("filled_map");
        Matcher shard = SHARD.matcher(path);
        if (!shard.matches()) shard = OLD_SHARD.matcher(path);
        if (shard.matches()) names.add(shard.group(1) + "_pottery_sherd");
        Matcher shape = SHAPE.matcher(path);
        if (shape.matches()) {
            names.add(shape.group(1) + "_planks");
            names.add(shape.group(1) + "s");
            names.add(shape.group(1));
        }
        if (depth > 2) return names;
        Set<String> all = new LinkedHashSet<>();
        for (String name : names) {
            all.add(name);
            all.addAll(lookalikes(name, depth + 1));
        }
        return new ArrayList<>(all);
    }

    // ---- Sounds and skins ----

    /** The click sound comes with the icon export (sounds aren't in any jar the server has). */
    private void copyClick() throws IOException {
        Path from = export.resolve("sounds").resolve("click.ogg");
        Path to = out.resolve("sounds").resolve("click.ogg");
        if (!Files.isRegularFile(from)) return;
        if (Files.isRegularFile(to) && Files.mismatch(from, to) == -1) return;
        Files.createDirectories(to.getParent());
        write(to, Files.readAllBytes(from));
    }

    private void skins() throws IOException {
        Path dir = out.resolve("skins");
        Files.createDirectories(dir);
        for (String uuid : players.get()) {
            if (!uuid.matches("[0-9a-f-]{36}")) continue;
            Path file = dir.resolve(uuid + ".png");
            if (Files.isRegularFile(file) && System.currentTimeMillis() - Files.getLastModifiedTime(file).toMillis() < SKIN_MAX_AGE) continue;
            try {
                byte[] skin = skin(uuid);
                if (skin != null) write(file, skin);
                // Mojang allows a few hundred a minute; there's no hurry.
                Thread.sleep(500);
            } catch (IOException | RuntimeException e) {
                Site.LOG.debug("No skin for {}: {}", uuid, e.toString());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    private byte[] skin(String uuid) throws IOException, InterruptedException {
        HttpResponse<String> profile = http.send(
            HttpRequest.newBuilder(URI.create("https://sessionserver.mojang.com/session/minecraft/profile/" + uuid.replace("-", "")))
                .timeout(Duration.ofSeconds(10)).build(),
            HttpResponse.BodyHandlers.ofString());
        if (profile.statusCode() != 200) return null;
        for (JsonElement property : JsonParser.parseString(profile.body()).getAsJsonObject().getAsJsonArray("properties")) {
            if (!property.getAsJsonObject().get("name").getAsString().equals("textures")) continue;
            String decoded = new String(Base64.getDecoder().decode(property.getAsJsonObject().get("value").getAsString()), StandardCharsets.UTF_8);
            JsonObject textures = JsonParser.parseString(decoded).getAsJsonObject().getAsJsonObject("textures");
            if (textures == null || !textures.has("SKIN")) return null;
            String url = textures.getAsJsonObject("SKIN").get("url").getAsString().replaceFirst("^http:", "https:");
            HttpResponse<byte[]> skin = http.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(10)).build(),
                HttpResponse.BodyHandlers.ofByteArray());
            return skin.statusCode() == 200 ? skin.body() : null;
        }
        return null;
    }

    /** Written beside and renamed over, so the site never serves half a file. */
    private static void write(Path file, byte[] bytes) throws IOException {
        Files.createDirectories(file.getParent());
        Path tmp = file.resolveSibling(file.getFileName() + ".tmp");
        Files.write(tmp, bytes);
        Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
}
