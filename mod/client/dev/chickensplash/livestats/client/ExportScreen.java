package dev.chickensplash.livestats.client;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.NativeImage;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import net.minecraft.SharedConstants;
import net.minecraft.client.Screenshot;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;

/**
 * Draws every item a page at a time, as the inventory would, and photographs the window: every
 * page on black first, then every page again on white, which between them give each pixel's
 * colour and how see-through it is. Each item is then cut out as a {@value #SIZE} pixel PNG with
 * a transparent background.
 *
 * Only a strip at the top, where the icons are, is black or white; the rest of the screen stays
 * a steady dark grey with the progress. Doing all the black pages before all the white ones
 * means the strip changes colour once, not twice a page: no flashing, which could trouble
 * someone with photosensitive epilepsy. Each item's black photograph is kept until its white one
 * is taken (64 by 64 pixels each, about 30 MB for every item in the game).
 *
 * Driven by the screen's ticks: a page is shown for a few frames before each photograph. Frames,
 * not ticks, as a window in the background draws far fewer of them, and a photograph taken too
 * soon holds the last page. As a check, a photograph whose background isn't the colour it should
 * be (the previous one still showing) is thrown away and taken again.
 */
final class ExportScreen extends Screen {
    /** Pixels an icon comes out at: four times the game's own 16, so they stay sharp. */
    static final int SIZE = 64;
    /** An icon and the gap around it, in window pixels. Both multiples of 4 (see extractRenderState). */
    private static final int CELL = SIZE + 8;
    private static final int MARGIN = 4;
    /** Ticks, and frames drawn, to let a page settle before photographing it. */
    private static final int SETTLE = 3;
    /**
     * Items a page, at most. The game draws GUI items through a shared atlas, and with hundreds
     * on screen at once it runs out of room and items turn up in each other's places.
     */
    private static final int PAGE_LIMIT = 48;

    private enum Step { SHOOT, WAITING, DONE }

    /** The calm part of the screen, outside the strip. */
    private static final int GREY = 0xFF202124;

    private final Screen parent;
    private final Path out;
    private final List<Item> items = BuiltInRegistries.ITEM.stream().filter(item -> item != Items.AIR).toList();
    private int columns;
    private int perPage;
    private int rows;
    private int page;
    /** Pages are shot on black, then all over again on white. */
    private boolean white;
    private Step step = Step.SHOOT;
    /** Each item's pixels on black, by its place in the list, until the white pass needs them. */
    private final Map<Integer, int[]> onBlack = new HashMap<>();
    private int ticks;
    /** Frames drawn since the page or its background last changed. */
    private int frames;
    private int written;
    private int retries;
    private String failure;

    ExportScreen(Screen parent, Path out) {
        super(Component.literal("Exporting icons"));
        this.parent = parent;
        this.out = out;
    }

    @Override
    protected void init() {
        var window = minecraft.getWindow();
        columns = Math.max(1, (window.getWidth() - 2 * MARGIN) / CELL);
        perPage = Math.min(PAGE_LIMIT, columns * Math.max(1, (window.getHeight() - 2 * MARGIN) / CELL));
        rows = (perPage + columns - 1) / columns;
        if (page == 0 && !white && step == Step.SHOOT && ticks == 0) start();
    }

    private void start() {
        try {
            if (Files.isDirectory(out)) {
                try (Stream<Path> old = Files.walk(out)) {
                    for (Path path : old.sorted(Comparator.reverseOrder()).toList()) Files.delete(path);
                }
            }
            Files.createDirectories(out);
            IconExport.LOG.info("Exporting {} items to {}, {} a page", items.size(), out, perPage);
        } catch (IOException e) {
            fail("Could not prepare " + out + ": " + e.getMessage());
        }
    }

    @Override
    public void tick() {
        if (step != Step.SHOOT) return;
        if (++ticks < SETTLE || frames < SETTLE) return;
        ticks = 0;
        step = Step.WAITING;
        Screenshot.takeScreenshot(minecraft.gameRenderer.mainRenderTarget(), image -> {
            try (image) {
                if (step == Step.DONE) return;
                if (!background(image, white ? 0xFFFFFFFF : 0xFF000000)) {
                    // Not drawn yet: try again once a few more frames are.
                    step = Step.SHOOT;
                    frames = 0;
                    if (++retries > 100) fail("The window never showed the page (is the game minimised?)");
                    return;
                }
                if (white) cutOut(image);
                else keepBlack(image);
            } catch (RuntimeException e) {
                fail("Could not cut the icons out: " + e);
            }
            if (step != Step.DONE) nextPage();
        });
    }

    private int pages() {
        return (items.size() + perPage - 1) / perPage;
    }

    private void nextPage() {
        page++;
        frames = 0;
        step = Step.SHOOT;
        if (page < pages()) return;
        if (!white) {
            white = true;
            page = 0;
            return;
        }
        step = Step.DONE;
        try {
            JsonObject index = new JsonObject();
            // The site only trusts exports from icon-export 1.0.3 on (before it, icons could be swapped).
            index.addProperty("exporter", IconExport.VERSION);
            index.addProperty("minecraft", SharedConstants.getCurrentVersion().name());
            index.addProperty("size", SIZE);
            index.addProperty("icons", written);
            index.addProperty("exported", Instant.now().toString());
            // Every item it tried, drawn or not, so the server can tell an item new since this
            // export from one that draws as nothing.
            JsonArray tried = new JsonArray();
            for (Item item : items) tried.add(BuiltInRegistries.ITEM.getKey(item).toString());
            index.add("items", tried);
            Files.writeString(out.resolve("index.json"), index.toString(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            fail("Could not write the index: " + e.getMessage());
            return;
        }
        // The button click the site plays: sounds are in the launcher's assets, which only a client has.
        var click = minecraft.getResourceManager().getResource(Identifier.withDefaultNamespace("sounds/random/click.ogg"));
        if (click.isPresent()) {
            try (var in = click.get().open()) {
                Files.createDirectories(out.resolve("sounds"));
                Files.copy(in, out.resolve("sounds").resolve("click.ogg"));
            } catch (IOException e) {
                IconExport.LOG.warn("Could not save the click sound: {}", e.getMessage());
            }
        }
        IconExport.LOG.info("Exported {} icons to {}", written, out);
    }

    /** Where an item's icon is in the window, by its place on the page. */
    private int left(int i) {
        return MARGIN + (i % columns) * CELL + (CELL - SIZE) / 2;
    }

    private int top(int i) {
        return MARGIN + (i / columns) * CELL + (CELL - SIZE) / 2;
    }

    /** The black pass: keeps each icon's pixels for the white pass. */
    private void keepBlack(NativeImage black) {
        int first = page * perPage;
        for (int i = 0; i < perPage && first + i < items.size(); i++) {
            int[] pixels = new int[SIZE * SIZE];
            for (int y = 0; y < SIZE; y++) {
                for (int x = 0; x < SIZE; x++) pixels[y * SIZE + x] = black.getPixel(left(i) + x, top(i) + y);
            }
            onBlack.put(first + i, pixels);
        }
    }

    /** The white pass: works out each icon's colour and transparency from the two photographs, and saves it. */
    private void cutOut(NativeImage white) {
        int first = page * perPage;
        for (int i = 0; i < perPage && first + i < items.size(); i++) {
            int[] black = onBlack.remove(first + i);
            if (black == null) continue;
            try (NativeImage icon = new NativeImage(SIZE, SIZE, true)) {
                boolean drawn = false;
                for (int y = 0; y < SIZE; y++) {
                    for (int x = 0; x < SIZE; x++) {
                        int pixel = unblend(black[y * SIZE + x], white.getPixel(left(i) + x, top(i) + y));
                        drawn |= pixel >>> 24 != 0;
                        icon.setPixel(x, y, pixel);
                    }
                }
                if (!drawn) continue;
                Identifier id = BuiltInRegistries.ITEM.getKey(items.get(first + i));
                Path file = out.resolve(id.getNamespace()).resolve(id.getPath() + ".png");
                Files.createDirectories(file.getParent());
                icon.writeToFile(file);
                written++;
            } catch (IOException e) {
                fail("Could not save an icon: " + e.getMessage());
                return;
            }
        }
    }

    /** The strip's height in GUI units, rounded up so it covers every window pixel of it. */
    private int stripUnits() {
        int scale = minecraft.getWindow().getGuiScale();
        return (stripPixels() + scale - 1) / scale;
    }

    /** The strip's height in window pixels: the rows of icons and the margins. */
    private int stripPixels() {
        return rows * CELL + 2 * MARGIN;
    }

    /**
     * Whether the corners of the icons' area, which no icon reaches, are the background colour.
     * Inside the area the strip always covers: the GUI is drawn in whole GUI units, so a window
     * whose width doesn't divide by the GUI scale keeps a pixel or two at its right edge unpainted.
     */
    private boolean background(NativeImage image, int colour) {
        int scale = minecraft.getWindow().getGuiScale();
        int painted = image.getWidth() / scale * scale;
        int right = Math.min(Math.min(painted, image.getWidth()), 2 * MARGIN + columns * CELL) - 1;
        int bottom = Math.min(image.getHeight(), stripPixels()) - 1;
        for (int pixel : new int[] {image.getPixel(0, 0), image.getPixel(right, 0), image.getPixel(0, bottom), image.getPixel(right, bottom)}) {
            if ((pixel | 0xFF000000) != colour) return false;
        }
        return true;
    }

    /**
     * A pixel drawn over black and over white: how much the white shows through is how
     * see-through it is, and the black copy divided by its opacity is its own colour.
     */
    private static int unblend(int black, int white) {
        int through = 0;
        for (int shift = 0; shift <= 16; shift += 8) through += ((white >> shift) & 0xFF) - ((black >> shift) & 0xFF);
        int alpha = Math.clamp(255 - Math.round(through / 3f), 0, 255);
        if (alpha == 0) return 0;
        int pixel = alpha << 24;
        for (int shift = 0; shift <= 16; shift += 8) {
            pixel |= Math.clamp(Math.round(((black >> shift) & 0xFF) * 255f / alpha), 0, 255) << shift;
        }
        return pixel;
    }

    private void fail(String message) {
        failure = message;
        onBlack.clear();
        step = Step.DONE;
        IconExport.LOG.error(message);
    }

    /** A steady grey, with the strip the icons are drawn on black or white: no panorama, no blur. */
    @Override
    public void extractBackground(GuiGraphicsExtractor graphics, int mouseX, int mouseY, float partialTick) {
        graphics.fill(0, 0, width, height, GREY);
        if (step == Step.DONE) return;
        // The strip in GUI units, rounded up so it covers every window pixel the corners check.
        int strip = stripUnits();
        graphics.fill(0, 0, width, strip, white ? 0xFFFFFFFF : 0xFF000000);
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor graphics, int mouseX, int mouseY, float partialTick) {
        if (step == Step.DONE) {
            String message = failure != null ? "Export failed: " + failure : "Exported " + written + " icons to " + out;
            String next = failure != null ? "Press Escape." : "Copy the live-stats-icons folder into the server's config/live-stats folder, then press Escape.";
            graphics.centeredText(font, message, width / 2, height / 2 - 6, 0xFFFFFFFF);
            graphics.centeredText(font, next, width / 2, height / 2 + 6, 0xFFFFFFFF);
            return;
        }
        int strip = stripUnits();
        int done = (white ? pages() : 0) + Math.min(page, pages());
        int middle = strip + (height - strip) / 2;
        graphics.centeredText(font, "Exporting icons: " + done * 100 / (2 * pages()) + "%", width / 2, middle - 6, 0xFFFFFFFF);
        graphics.centeredText(font, "Keep this window in front. Escape cancels.", width / 2, middle + 6, 0xFFA0A0A0);
        // Scaled so one unit is 4 window pixels whatever the GUI scale: a 16 unit item is then
        // SIZE pixels, and the cells (multiples of 4 pixels) fall on whole units.
        frames++;
        float scale = 4f / minecraft.getWindow().getGuiScale();
        graphics.pose().pushMatrix();
        graphics.pose().scale(scale, scale);
        int first = page * perPage;
        // An item that can't be drawn ends the export with a message rather than taking the game down.
        try {
            for (int i = 0; i < perPage && first + i < items.size(); i++) {
                graphics.item(new ItemStack(items.get(first + i)), left(i) / 4, top(i) / 4);
            }
        } catch (RuntimeException e) {
            fail("Could not draw the items: " + e);
        } finally {
            graphics.pose().popMatrix();
        }
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }

    @Override
    public void onClose() {
        onBlack.clear();
        step = Step.DONE;
        minecraft.gui.setScreen(parent);
    }
}
