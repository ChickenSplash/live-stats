package dev.chickensplash.livestats.mixin;

import dev.chickensplash.livestats.Mobs;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.world.entity.Bucketable;
import net.minecraft.world.entity.Mob;
import net.minecraft.world.item.ItemStack;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * A fish or axolotl let out of a bucket is a new mob with a new UUID. Every bucketable mob saves
 * and loads its bucket through these two, so the bucket carries its record's id across.
 */
@Mixin(Bucketable.class)
public interface BucketableMixin {
    @Inject(method = "saveDefaultDataToBucketTag", at = @At("RETURN"))
    private static void liveStats$save(Mob mob, ItemStack stack, CallbackInfo ci) {
        Mobs.bucketed(mob, stack);
    }

    @Inject(method = "loadDefaultDataFromBucketTag", at = @At("RETURN"))
    private static void liveStats$load(Mob mob, CompoundTag tag, CallbackInfo ci) {
        Mobs.unbucketed(mob, tag);
    }
}
