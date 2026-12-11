package dev.chickensplash.livestats.mixin;

import dev.chickensplash.livestats.Mobs;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.world.entity.LivingEntity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Jumps, falls, damage and deaths, where the game counts them for players. */
@Mixin(LivingEntity.class)
public abstract class LivingEntityMixin {
    @Shadow protected boolean dead;
    @Unique private float liveStats$health;

    @Inject(method = "jumpFromGround", at = @At("HEAD"))
    private void liveStats$jump(CallbackInfo ci) {
        Mobs.jumped((LivingEntity) (Object) this);
    }

    @Inject(method = "causeFallDamage", at = @At("HEAD"))
    private void liveStats$fall(double distance, float multiplier, DamageSource source, CallbackInfoReturnable<Boolean> cir) {
        Mobs.fell((LivingEntity) (Object) this, distance);
    }

    @Inject(method = "actuallyHurt", at = @At("HEAD"))
    private void liveStats$beforeHurt(ServerLevel level, DamageSource source, float amount, CallbackInfo ci) {
        liveStats$health = ((LivingEntity) (Object) this).getHealth();
    }

    @Inject(method = "actuallyHurt", at = @At("RETURN"))
    private void liveStats$afterHurt(ServerLevel level, DamageSource source, float amount, CallbackInfo ci) {
        LivingEntity self = (LivingEntity) (Object) this;
        Mobs.hurt(self, source, liveStats$health - self.getHealth());
    }

    @Inject(method = "die", at = @At("HEAD"))
    private void liveStats$die(DamageSource source, CallbackInfo ci) {
        LivingEntity self = (LivingEntity) (Object) this;
        // The game's own check, a line later: only the first death counts.
        if (!self.isRemoved() && !dead) Mobs.died(self, source);
    }
}
