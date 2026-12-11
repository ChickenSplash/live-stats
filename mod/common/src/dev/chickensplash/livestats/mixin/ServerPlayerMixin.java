package dev.chickensplash.livestats.mixin;

import dev.chickensplash.livestats.Mobs;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.damagesource.DamageSource;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Players die in a method of their own: a player a named mob kills. */
@Mixin(ServerPlayer.class)
public abstract class ServerPlayerMixin {
    @Inject(method = "die", at = @At("HEAD"))
    private void liveStats$die(DamageSource source, CallbackInfo ci) {
        Mobs.died((ServerPlayer) (Object) this, source);
    }
}
