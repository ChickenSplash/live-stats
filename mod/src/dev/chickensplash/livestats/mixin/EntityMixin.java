package dev.chickensplash.livestats.mixin;

import dev.chickensplash.livestats.MobHolder;
import dev.chickensplash.livestats.Mobs;
import net.minecraft.network.chat.Component;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.MoverType;
import net.minecraft.world.phys.Vec3;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Every entity learns which named mob it is (null for nearly all), and a named mob's moves are
 * measured: Entity.move is where all its own movement and every push goes, and rideTick where
 * whatever it rides carries it. For everything else each hook is one field read.
 */
@Mixin(Entity.class)
public abstract class EntityMixin implements MobHolder {
    @Unique private Mobs.Mob liveStats$mob;
    @Unique private String liveStats$fromBucket;
    @Unique private double liveStats$x;
    @Unique private double liveStats$y;
    @Unique private double liveStats$z;

    @Override
    public Mobs.Mob liveStats$mob() {
        return liveStats$mob;
    }

    @Override
    public void liveStats$mob(Mobs.Mob mob) {
        liveStats$mob = mob;
    }

    @Override
    public String liveStats$fromBucket() {
        return liveStats$fromBucket;
    }

    @Override
    public void liveStats$fromBucket(String id) {
        liveStats$fromBucket = id;
    }

    @Unique
    private void liveStats$before() {
        Entity self = (Entity) (Object) this;
        liveStats$x = self.getX();
        liveStats$y = self.getY();
        liveStats$z = self.getZ();
    }

    @Inject(method = "move", at = @At("HEAD"))
    private void liveStats$beforeMove(MoverType type, Vec3 movement, CallbackInfo ci) {
        if (liveStats$mob != null) liveStats$before();
    }

    @Inject(method = "move", at = @At("RETURN"))
    private void liveStats$afterMove(MoverType type, Vec3 movement, CallbackInfo ci) {
        Mobs.Mob mob = liveStats$mob;
        if (mob == null) return;
        Entity self = (Entity) (Object) this;
        Mobs.moved(self, mob, self.getX() - liveStats$x, self.getY() - liveStats$y, self.getZ() - liveStats$z);
    }

    @Inject(method = "rideTick", at = @At("HEAD"))
    private void liveStats$beforeRide(CallbackInfo ci) {
        if (liveStats$mob != null) liveStats$before();
    }

    @Inject(method = "rideTick", at = @At("RETURN"))
    private void liveStats$afterRide(CallbackInfo ci) {
        Mobs.Mob mob = liveStats$mob;
        if (mob == null) return;
        Entity self = (Entity) (Object) this;
        Mobs.rode(self, mob, self.getX() - liveStats$x, self.getY() - liveStats$y, self.getZ() - liveStats$z);
    }

    @Inject(method = "setCustomName", at = @At("RETURN"))
    private void liveStats$named(Component name, CallbackInfo ci) {
        Mobs.named((Entity) (Object) this);
    }
}
