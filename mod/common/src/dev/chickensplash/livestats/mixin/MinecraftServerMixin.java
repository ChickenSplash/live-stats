package dev.chickensplash.livestats.mixin;

import dev.chickensplash.livestats.LiveStats;
import net.minecraft.server.MinecraftServer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** The world saving (autosave, /save-all, shutdown): named mobs save with it. */
@Mixin(MinecraftServer.class)
public abstract class MinecraftServerMixin {
    @Inject(method = "saveEverything", at = @At("RETURN"))
    private void liveStats$saved(boolean silent, boolean flush, boolean force, CallbackInfoReturnable<Boolean> cir) {
        LiveStats.saved();
    }
}
