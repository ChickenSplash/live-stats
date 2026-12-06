package dev.chickensplash.livestats.mixin;

import dev.chickensplash.livestats.Mobs;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.world.entity.player.Player;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Players take damage in a method of their own: damage a named mob deals them. */
@Mixin(Player.class)
public abstract class PlayerMixin {
    @Unique private float liveStats$health;

    @Inject(method = "actuallyHurt", at = @At("HEAD"))
    private void liveStats$beforeHurt(ServerLevel level, DamageSource source, float amount, CallbackInfo ci) {
        liveStats$health = ((Player) (Object) this).getHealth();
    }

    @Inject(method = "actuallyHurt", at = @At("RETURN"))
    private void liveStats$afterHurt(ServerLevel level, DamageSource source, float amount, CallbackInfo ci) {
        Player self = (Player) (Object) this;
        Mobs.hurt(self, source, liveStats$health - self.getHealth());
    }
}
