package dev.chickensplash.iconexport;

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
 * Adds an "Export icons" button to the pause menu, which saves every item as the inventory draws
 * it ({@link ExportScreen}) into {@code <game folder>/icon-export}. The pause menu rather than the
 * title screen because items only get their data (and so can be drawn) once a world is loaded:
 * any world will do, a server included.
 */
public final class IconExport implements ClientModInitializer {
    static final Logger LOG = LoggerFactory.getLogger("icon-export");
    static final String VERSION = FabricLoader.getInstance().getModContainer("icon-export")
        .map(mod -> mod.getMetadata().getVersion().getFriendlyString())
        .orElse("unknown");

    @Override
    public void onInitializeClient() {
        ScreenEvents.AFTER_INIT.register((minecraft, screen, width, height) -> {
            if (!(screen instanceof PauseScreen)) return;
            Path out = minecraft.gameDirectory.toPath().resolve("icon-export");
            Screens.getWidgets(screen).add(Button.builder(Component.literal("Export icons"),
                    button -> minecraft.gui.setScreen(new ExportScreen(screen, out)))
                .bounds(4, 4, 90, 20)
                .build());
        });
    }
}
