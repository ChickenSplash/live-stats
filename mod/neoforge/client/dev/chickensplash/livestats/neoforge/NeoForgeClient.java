package dev.chickensplash.livestats.neoforge;

import dev.chickensplash.livestats.client.IconExport;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.fml.ModContainer;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.client.event.ScreenEvent;
import net.neoforged.neoforge.common.NeoForge;

/** The mod in a NeoForge client: the pause menu's Export icons button ({@link IconExport}). */
@Mod(value = "live_stats", dist = Dist.CLIENT)
public final class NeoForgeClient {
    public NeoForgeClient(ModContainer container) {
        IconExport.VERSION = container.getModInfo().getVersion().toString();
        NeoForge.EVENT_BUS.addListener(ScreenEvent.Init.Post.class, event -> {
            Screen screen = event.getScreen();
            Button button = IconExport.button(Minecraft.getInstance(), screen, event.getListenersList(), screen.width, screen.height);
            if (button != null) event.addListener(button);
        });
    }
}
