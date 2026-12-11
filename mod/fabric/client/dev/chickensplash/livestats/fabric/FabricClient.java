package dev.chickensplash.livestats.fabric;

import dev.chickensplash.livestats.client.IconExport;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.screen.v1.ScreenEvents;
import net.fabricmc.fabric.api.client.screen.v1.Screens;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.gui.components.Button;

/** The mod in a Fabric client: the pause menu's Export icons button ({@link IconExport}). */
public final class FabricClient implements ClientModInitializer {
    @Override
    public void onInitializeClient() {
        IconExport.VERSION = FabricLoader.getInstance().getModContainer("live-stats")
            .map(mod -> mod.getMetadata().getVersion().getFriendlyString())
            .orElse("unknown");
        ScreenEvents.AFTER_INIT.register((minecraft, screen, width, height) -> {
            Button button = IconExport.button(minecraft, screen, Screens.getWidgets(screen), width, height);
            if (button != null) Screens.getWidgets(screen).add(button);
        });
    }
}
