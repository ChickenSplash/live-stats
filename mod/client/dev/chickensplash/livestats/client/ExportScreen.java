package dev.chickensplash.livestats.client;

import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.NativeImage;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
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
 * Draws every item a page at a time, as the inventory would, and photographs the window: once
 * on black and once on white, which between them give each pixel's colour and how see-through
 * it is. Each item is then cut out as a {@value #SIZE} pixel PNG with a transparent background.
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

    private enum Step { BLACK, WAITING_BLACK, WHITE, WAITING_WHITE, DONE }

    private final Screen parent;
    private final Path out;
    private final List<Item> items = BuiltInRegistries.ITEM.stream().filter(item -> item != Items.AIR).toList();
    private int columns;
    private int perPage;
    private int page;
    private Step step = Step.BLACK;
    private int ticks;
    /** Frames drawn since the page or its background last changed. */
    private int frames;
    private NativeImage onBlack;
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
        if (page == 0 && step == Step.BLACK && ticks == 0) start();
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
        if (step == Step.DONE || step == Step.WAITING_BLACK || step == Step.WAITING_WHITE) return;
        if (++ticks < SETTLE || frames < SETTLE) return;
        ticks = 0;
        boolean black = step == Step.BLACK;
        step = black ? Step.WAITING_BLACK : Step.WAITING_WHITE;
        Screenshot.takeScreenshot(minecraft.gameRenderer.mainRenderTarget(), image -> {
            if (step == Step.DONE) {
                image.close();
            } else if (!background(image, black ? 0xFF000000 : 0xFFFFFFFF)) {
                // Not drawn yet: try again once a few more frames are.
                image.close();
                step = black ? Step.BLACK : Step.WHITE;
                frames = 0;
                if (++retries > 100) fail("The window never showed the page (is the game minimised?)");
            } else if (black) {
                onBlack = image;
                step = Step.WHITE;
                frames = 0;
            } else {
                try (image) {
                    cutOut(onBlack, image);
                } catch (RuntimeException e) {
                    fail("Could not cut the icons out: " + e);
                } finally {
                    onBlack.close();
                    onBlack = null;
                }
                if (step != Step.DONE) nextPage();
            }
        });
    }

    private void nextPage() {
        page++;
        frames = 0;
        if (page * perPage < items.size()) {
            step = Step.BLACK;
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

    /** Works out each icon's colour and transparency from the two photographs, and saves it. */
    private void cutOut(NativeImage black, NativeImage white) {
        int first = page * perPage;
        for (int i = 0; i < perPage && first + i < items.size(); i++) {
            int left = MARGIN + (i % columns) * CELL + (CELL - SIZE) / 2;
            int top = MARGIN + (i / columns) * CELL + (CELL - SIZE) / 2;
            try (NativeImage icon = new NativeImage(SIZE, SIZE, true)) {
                boolean drawn = false;
                for (int y = 0; y < SIZE; y++) {
                    for (int x = 0; x < SIZE; x++) {
                        int pixel = unblend(black.getPixel(left + x, top + y), white.getPixel(left + x, top + y));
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

    /** Whether the photograph's corners, which no icon reaches, are the background colour. */
    private static boolean background(NativeImage image, int colour) {
        int right = image.getWidth() - 1;
        int bottom = image.getHeight() - 1;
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
        step = Step.DONE;
        IconExport.LOG.error(message);
    }

    /** Plain black or white, nothing else: no panorama, no blur. */
    @Override
    public void extractBackground(GuiGraphicsExtractor graphics, int mouseX, int mouseY, float partialTick) {
        boolean white = step == Step.WHITE || step == Step.WAITING_WHITE;
        graphics.fill(0, 0, width, height, white ? 0xFFFFFFFF : 0xFF000000);
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor graphics, int mouseX, int mouseY, float partialTick) {
        if (step == Step.DONE) {
            String message = failure != null ? "Export failed: " + failure : "Exported " + written + " icons to " + out;
            String next = failure != null ? "Press Escape." : "Copy that folder to the server as config/live-stats/icons, then press Escape.";
            graphics.centeredText(font, message, width / 2, height / 2 - 6, 0xFFFFFFFF);
            graphics.centeredText(font, next, width / 2, height / 2 + 6, 0xFFFFFFFF);
            return;
        }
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
                int left = MARGIN + (i % columns) * CELL + (CELL - SIZE) / 2;
                int top = MARGIN + (i / columns) * CELL + (CELL - SIZE) / 2;
                graphics.item(new ItemStack(items.get(first + i)), left / 4, top / 4);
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
        if (onBlack != null) onBlack.close();
        onBlack = null;
        step = Step.DONE;
        minecraft.gui.setScreen(parent);
    }
}
