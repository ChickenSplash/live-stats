package dev.chickensplash.livestats.mixin;

import dev.chickensplash.livestats.Mobs;
import net.minecraft.world.entity.ConversionParams;
import net.minecraft.world.entity.EntitySpawnReason;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.Mob;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * Converting (villager to zombie villager, tadpole to frog) makes a new mob with a new UUID:
 * while it's made, the old one is noted, so the new one carries on its record.
 */
@Mixin(Mob.class)
public abstract class MobMixin {
    @Inject(
        method = "convertTo(Lnet/minecraft/world/entity/EntityType;Lnet/minecraft/world/entity/ConversionParams;Lnet/minecraft/world/entity/EntitySpawnReason;Lnet/minecraft/world/entity/ConversionParams$AfterConversion;)Lnet/minecraft/world/entity/Mob;",
        at = @At("HEAD"))
    private void liveStats$converting(
        EntityType<?> type, ConversionParams params, EntitySpawnReason reason, ConversionParams.AfterConversion<?> after, CallbackInfoReturnable<Mob> cir
    ) {
        Mobs.converting((Mob) (Object) this);
    }

    @Inject(
        method = "convertTo(Lnet/minecraft/world/entity/EntityType;Lnet/minecraft/world/entity/ConversionParams;Lnet/minecraft/world/entity/EntitySpawnReason;Lnet/minecraft/world/entity/ConversionParams$AfterConversion;)Lnet/minecraft/world/entity/Mob;",
        at = @At("RETURN"))
    private void liveStats$converted(
        EntityType<?> type, ConversionParams params, EntitySpawnReason reason, ConversionParams.AfterConversion<?> after, CallbackInfoReturnable<Mob> cir
    ) {
        Mobs.converted();
    }
}
