package dev.chickensplash.livestats.mixin;

import dev.chickensplash.livestats.Mobs;
import net.minecraft.world.entity.monster.cubemob.AbstractCubeMob;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Slimes jump their own way, without LivingEntity's. */
@Mixin(AbstractCubeMob.class)
public abstract class CubeMobMixin {
    @Inject(method = "jumpFromGround", at = @At("HEAD"))
    private void liveStats$jump(CallbackInfo ci) {
        Mobs.jumped((AbstractCubeMob) (Object) this);
    }
}
