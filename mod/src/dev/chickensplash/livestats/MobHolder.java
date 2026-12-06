package dev.chickensplash.livestats;

/**
 * Added to every entity by the mixins ({@code mixin/EntityMixin}): which named mob it is, if it is
 * one ({@link Mobs}), and the record a bucket said it was, until it is in the world.
 */
public interface MobHolder {
    Mobs.Mob liveStats$mob();

    void liveStats$mob(Mobs.Mob mob);

    String liveStats$fromBucket();

    void liveStats$fromBucket(String id);
}
