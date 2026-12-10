package dev.chickensplash.livestats.client;

import java.nio.file.Path;
import java.util.List;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.screen.v1.ScreenEvents;
import net.fabricmc.fabric.api.client.screen.v1.Screens;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.PauseScreen;
import net.minecraft.network.chat.Component;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The live-stats mod's only part in a game client: an "Export icons" button under the pause menu's bottom row,
 * which saves every item as the inventory draws it ({@link ExportScreen}) into
 * {@code <game folder>/live-stats-icons}, with the game's click sound. Copied into a server's
 * config/live-stats/icons, they're the icons its website shows. The pause menu rather than the
 * title screen because items only get their data (and so can be drawn) once a world is loaded:
 * any world will do, a server included.
 */
public final class IconExport implements ClientModInitializer {
    static final Logger LOG = LoggerFactory.getLogger("live-stats");
    static final String VERSION = FabricLoader.getInstance().getModContainer("live-stats")
        .map(mod -> mod.getMetadata().getVersion().getFriendlyString())
        .orElse("unknown");

    @Override
    public void onInitializeClient() {
        ScreenEvents.AFTER_INIT.register((minecraft, screen, width, height) -> {
            if (!(screen instanceof PauseScreen)) return;
            Path out = minecraft.gameDirectory.toPath().resolve("live-stats-icons");
            // Below the menu's bottom row (Disconnect, or whatever other mods have put there by
            // now), exactly as wide: other mods' small buttons beside the menu don't widen it.
            List<AbstractWidget> widgets = Screens.getWidgets(screen);
            int bottom = 0;
            for (AbstractWidget widget : widgets) {
                if (widget instanceof Button) bottom = Math.max(bottom, widget.getY() + widget.getHeight());
            }
            int left = width, right = 0;
            for (AbstractWidget widget : widgets) {
                if (!(widget instanceof Button) || widget.getY() + widget.getHeight() != bottom) continue;
                left = Math.min(left, widget.getX());
                right = Math.max(right, widget.getX() + widget.getWidth());
            }
            if (right <= left) {
                // A pause menu with no buttons (F3+Esc): nowhere sensible to go, so the corner.
                left = 4;
                right = 94;
                bottom = 0;
            }
            int y = Math.min(bottom + 4, height - 24);
            widgets.add(Button.builder(Component.literal("Export icons"),
                    button -> minecraft.gui.setScreen(new ExportScreen(screen, out)))
                .bounds(left, y, right - left, 20)
                .build());
        });
    }
}
