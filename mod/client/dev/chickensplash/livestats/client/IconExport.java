package dev.chickensplash.livestats.client;

import java.nio.file.Path;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.screen.v1.ScreenEvents;
import net.fabricmc.fabric.api.client.screen.v1.Screens;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.PauseScreen;
import net.minecraft.network.chat.Component;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The live-stats mod's only part in a game client: an "Export icons" button in the pause menu,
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
            Screens.getWidgets(screen).add(Button.builder(Component.literal("Export icons"),
                    button -> minecraft.gui.setScreen(new ExportScreen(screen, out)))
                .bounds(4, 4, 90, 20)
                .build());
        });
    }
}
