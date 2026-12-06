package dev.chickensplash.livestats.mixin;

import dev.chickensplash.livestats.Mobs;
import net.minecraft.world.entity.monster.cubemob.MagmaCube;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Magma cubes jump their own way again, without the slime's. */
@Mixin(MagmaCube.class)
public abstract class MagmaCubeMixin {
    @Inject(method = "jumpFromGround", at = @At("HEAD"))
    private void liveStats$jump(CallbackInfo ci) {
        Mobs.jumped((MagmaCube) (Object) this);
    }
}
