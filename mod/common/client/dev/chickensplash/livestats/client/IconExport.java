package dev.chickensplash.livestats.client;

import java.nio.file.Path;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.PauseScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The live-stats mod's only part in a game client: an "Export icons" button under the pause menu's bottom row,
 * which saves every item as the inventory draws it ({@link ExportScreen}) into
 * {@code <game folder>/live-stats-icons}, with the game's click sound. Copied into a server's
 * config/live-stats/icons, they're the icons its website shows. The pause menu rather than the
 * title screen because items only get their data (and so can be drawn) once a world is loaded:
 * any world will do, a server included. Each loader's client entry point adds the button
 * {@link #button} makes once the pause menu has its own.
 */
public final class IconExport {
    static final Logger LOG = LoggerFactory.getLogger("live-stats");
    /** The mod's version, written into the export: set by the loader's entry point. */
    public static volatile String VERSION = "unknown";

    private IconExport() {}

    /**
     * The button for this screen, or null if it isn't the pause menu. widgets are what the screen
     * has so far: the button goes below the menu's bottom row (Disconnect, or whatever other mods
     * have put there by now), exactly as wide; other mods' small buttons beside the menu don't widen it.
     */
    public static Button button(Minecraft minecraft, Screen screen, List<?> widgets, int width, int height) {
        if (!(screen instanceof PauseScreen)) return null;
        Path out = minecraft.gameDirectory.toPath().resolve("live-stats-icons");
        int bottom = 0;
        for (Object widget : widgets) {
            if (widget instanceof Button button) bottom = Math.max(bottom, button.getY() + button.getHeight());
        }
        int left = width, right = 0;
        for (Object widget : widgets) {
            if (!(widget instanceof Button button) || button.getY() + button.getHeight() != bottom) continue;
            AbstractWidget box = button;
            left = Math.min(left, box.getX());
            right = Math.max(right, box.getX() + box.getWidth());
        }
        if (right <= left) {
            // A pause menu with no buttons (F3+Esc): nowhere sensible to go, so the corner.
            left = 4;
            right = 94;
            bottom = 0;
        }
        int y = Math.min(bottom + 4, height - 24);
        return Button.builder(Component.literal("Export icons"),
                button -> minecraft.gui.setScreen(new ExportScreen(screen, out)))
            .bounds(left, y, right - left, 20)
            .build();
    }
}
