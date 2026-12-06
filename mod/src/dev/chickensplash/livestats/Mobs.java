package dev.chickensplash.livestats;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import it.unimi.dsi.fastutil.objects.Object2LongMap;
import it.unimi.dsi.fastutil.objects.Object2LongOpenHashMap;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerEntityEvents;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.stats.Stats;
import net.minecraft.tags.FluidTags;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntityReference;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.OwnableEntity;
import net.minecraft.world.entity.ai.navigation.FlyingPathNavigation;
import net.minecraft.world.entity.animal.equine.AbstractHorse;
import net.minecraft.world.entity.animal.happyghast.HappyGhast;
import net.minecraft.world.entity.animal.nautilus.AbstractNautilus;
import net.minecraft.world.entity.animal.pig.Pig;
import net.minecraft.world.entity.monster.Strider;
import net.minecraft.world.entity.npc.villager.VillagerData;
import net.minecraft.world.entity.npc.villager.VillagerDataHolder;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.entity.vehicle.boat.AbstractBoat;
import net.minecraft.world.entity.vehicle.minecart.AbstractMinecart;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.component.CustomData;
import net.minecraft.world.level.storage.LevelResource;

/**
 * Statistics for named mobs, kept the way the game keeps a player's: the same statistics, worked
 * out the same way, in the same layout ("minecraft:custom", then "minecraft:walk_one_cm", then a
 * count). The game keeps nothing like this for mobs, so the mixins in {@code mixin/} report what
 * happens and this adds it up.
 *
 * <ul>
 *   <li>Which mobs: any living thing but a player with a custom name. A mob is noticed when it
 *       comes into the world (its chunk loads, it spawns) or is named while there.
 *   <li>Who it is: its UUID, but a record outlives that. A mob that converts (a villager turned
 *       zombie villager, a tadpole grown into a frog) is a new entity with a new UUID, and so is a
 *       fish or axolotl let out of a bucket; both carry on the record they had. Its id is the
 *       first UUID it was seen with.
 *   <li>Only a mob in a ticking chunk moves, so there is nothing to follow for the rest.
 * </ul>
 *
 * Kept in {@code <world>/live-stats/mobs.json}, so it goes with the world and its backups. All of
 * this runs on the server thread.
 */
public final class Mobs {
    private static final String CUSTOM = "minecraft:custom";
    private static final String KILLED = "minecraft:killed";
    private static final String KILLED_BY = "minecraft:killed_by";
    /** Ticks spent in a ticking chunk: the mob's own play time. Not a statistic the game has. */
    static final String TIME = "live-stats:time_active";
    /** A guard against someone naming a whole farm: past this, newly named mobs aren't followed. */
    private static final int MAX_MOBS = 2000;
    private static final long SAVE_MS = 60_000;
    /** Added to a bucket's copy of the mob, so letting it out carries on its record. */
    private static final String BUCKET_KEY = "live_stats_id";
    /** Flyers the game moves without a flying navigator. */
    private static final Set<String> FLYERS = Set.of(
        "minecraft:bat", "minecraft:blaze", "minecraft:ender_dragon", "minecraft:ghast", "minecraft:happy_ghast",
        "minecraft:phantom", "minecraft:vex", "minecraft:wither");

    private static final String SWIM = Stats.SWIM_ONE_CM.toString();
    private static final String WALK_UNDER_WATER = Stats.WALK_UNDER_WATER_ONE_CM.toString();
    private static final String WALK_ON_WATER = Stats.WALK_ON_WATER_ONE_CM.toString();
    private static final String CLIMB = Stats.CLIMB_ONE_CM.toString();
    private static final String SPRINT = Stats.SPRINT_ONE_CM.toString();
    private static final String CROUCH = Stats.CROUCH_ONE_CM.toString();
    private static final String WALK = Stats.WALK_ONE_CM.toString();
    private static final String AVIATE = Stats.AVIATE_ONE_CM.toString();
    private static final String FLY = Stats.FLY_ONE_CM.toString();
    private static final String FALL = Stats.FALL_ONE_CM.toString();
    private static final String JUMP = Stats.JUMP.toString();
    private static final String DAMAGE_TAKEN = Stats.DAMAGE_TAKEN.toString();
    private static final String DAMAGE_DEALT = Stats.DAMAGE_DEALT.toString();
    private static final String MOB_KILLS = Stats.MOB_KILLS.toString();
    private static final String PLAYER_KILLS = Stats.PLAYER_KILLS.toString();
    private static final String DEATHS = Stats.DEATHS.toString();

    /** The one in use, for the mixins: null while there is no server. */
    static Mobs active;
    private static boolean failed;

    /** One named mob, alive or not. */
    public static final class Mob {
        final String id;
        final List<UUID> uuids = new ArrayList<>();
        String name = "";
        /** False once its name was taken away: it is kept, but not followed or shown. */
        boolean named = true;
        /** Every name it has had, and every kind of mob it has been, with when: { name, at }, { type, at }. */
        final JsonArray names = new JsonArray();
        String type = "";
        final JsonArray types = new JsonArray();
        /** When it was first and last seen, in milliseconds since 1970. */
        long first;
        long seen;
        /** In a loaded chunk now; in a bucket; gone from the world without dying (despawned, peaceful). */
        boolean loaded;
        boolean bucket;
        boolean gone;
        /** { at, message, by: { type, name } }, once it has died. */
        JsonObject death;
        JsonObject owner;
        String dim;
        int x;
        int y;
        int z;
        float health;
        float maxHealth;
        boolean baby;
        String profession;
        int tier;
        final Map<String, Object2LongOpenHashMap<String>> stats = new LinkedHashMap<>();
        /** Statistics changed since they were last sent: type, then entries. */
        final Map<String, Set<String>> changed = new HashMap<>();
        /** What was last sent of everything but the statistics; null when nothing has been. */
        JsonObject sent;
        /** Something other than a statistic changed: worth comparing even while it isn't loaded. */
        boolean touched;
        LivingEntity entity;
        int lastTick;

        Mob(String id) {
            this.id = id;
        }

        void add(String type, String key, long n) {
            if (n <= 0) return;
            stats.computeIfAbsent(type, t -> new Object2LongOpenHashMap<>()).addTo(key, n);
            changed.computeIfAbsent(type, t -> new HashSet<>()).add(key);
        }
    }

    private final Map<String, Mob> byId = new LinkedHashMap<>();
    private final Map<UUID, Mob> byUuid = new HashMap<>();
    private final Path file;
    private final Function<UUID, String> playerName;
    /** The mob in the middle of converting, while the game makes the new one. */
    private Entity converting;
    private boolean dirty;
    private long savedAt = System.currentTimeMillis();
    private boolean full;

    private Mobs(Path file, Function<UUID, String> playerName) {
        this.file = file;
        this.playerName = playerName;
    }

    /** The world's events, once, at start-up: they look for whichever Mobs is active. */
    static void register() {
        ServerEntityEvents.ENTITY_LOAD.register((entity, level) -> guard(() -> active.track(entity)));
        ServerEntityEvents.ENTITY_UNLOAD.register((entity, level) -> guard(() -> active.unloaded(entity)));
    }

    /** Before the worlds load, so nothing loading goes unseen. */
    static void start(MinecraftServer server, Function<UUID, String> playerName) {
        Mobs mobs = new Mobs(server.getWorldPath(LevelResource.ROOT).resolve("live-stats").resolve("mobs.json"), playerName);
        mobs.load();
        failed = false;
        active = mobs;
    }

    /** Once the worlds are up: anything named that slipped past (nothing should). */
    void sweep(MinecraftServer server) {
        for (ServerLevel level : server.getAllLevels()) {
            for (Entity entity : level.getAllEntities()) {
                if (entity.hasCustomName()) track(entity);
            }
        }
    }

    /** After the game saves the world: save with it. */
    static void saveNow() {
        if (active != null && !failed) active.save();
    }

    static void stop() {
        Mobs mobs = active;
        active = null;
        if (mobs != null && !failed) mobs.save();
    }

    /** Never take the game down over a statistic: the first failure turns mob statistics off. */
    private static void guard(Runnable work) {
        if (active == null || failed) return;
        try {
            work.run();
        } catch (RuntimeException e) {
            failed = true;
            LiveStats.LOG.error("Mob statistics failed, turning them off", e);
        }
    }

    private static Mob mob(Entity entity) {
        return entity == null ? null : ((MobHolder) entity).liveStats$mob();
    }

    private static String typeId(Entity entity) {
        return String.valueOf(BuiltInRegistries.ENTITY_TYPE.getKey(entity.getType()));
    }

    private static JsonObject entry(String key, String value) {
        JsonObject entry = new JsonObject();
        entry.addProperty(key, value);
        entry.addProperty("at", System.currentTimeMillis());
        return entry;
    }

    // ---- What the mixins report ----

    private static int cm(double squared) {
        return Math.round((float) Math.sqrt(squared) * 100.0f);
    }

    /**
     * It moved under its own steam, or was pushed: the game's own sorting of a player's movement
     * (ServerPlayer.checkMovementStatistics), the same tests in the same order. Teleports don't
     * come this way, so they don't count, as for players. One difference: the game counts a
     * player's flying only past 25 cm a move, which would lose most of a slow flyer's.
     */
    public static void moved(Entity entity, Mob mob, double dx, double dy, double dz) {
        if (failed || entity.isPassenger() || (dx == 0 && dy == 0 && dz == 0) || !(entity instanceof LivingEntity living)) return;
        try {
            if (living.isSwimming()) mob.add(CUSTOM, SWIM, cm(dx * dx + dy * dy + dz * dz));
            else if (living.isEyeInFluid(FluidTags.WATER)) mob.add(CUSTOM, WALK_UNDER_WATER, cm(dx * dx + dy * dy + dz * dz));
            else if (living.isInWater()) mob.add(CUSTOM, WALK_ON_WATER, cm(dx * dx + dz * dz));
            else if (living.onClimbable()) {
                if (dy > 0) mob.add(CUSTOM, CLIMB, Math.round(dy * 100.0));
            } else if (living.onGround()) {
                mob.add(CUSTOM, living.isSprinting() ? SPRINT : living.isCrouching() ? CROUCH : WALK, cm(dx * dx + dz * dz));
            } else if (living.isFallFlying()) mob.add(CUSTOM, AVIATE, cm(dx * dx + dy * dy + dz * dz));
            else {
                int flat = cm(dx * dx + dz * dz);
                if (flat > 25 || flyer(living)) mob.add(CUSTOM, FLY, flat);
            }
        } catch (RuntimeException e) {
            fail(e);
        }
    }

    private static boolean flyer(LivingEntity living) {
        return living.isNoGravity()
            || (living instanceof net.minecraft.world.entity.Mob m && m.getNavigation() instanceof FlyingPathNavigation)
            || FLYERS.contains(typeId(living));
    }

    /** Carried by something it rides: as ServerPlayer.checkRidingStatistics. */
    public static void rode(Entity entity, Mob mob, double dx, double dy, double dz) {
        if (failed || !entity.isPassenger() || (dx == 0 && dy == 0 && dz == 0)) return;
        try {
            Entity vehicle = entity.getVehicle();
            Object stat = vehicle instanceof AbstractMinecart ? Stats.MINECART_ONE_CM
                : vehicle instanceof AbstractBoat ? Stats.BOAT_ONE_CM
                : vehicle instanceof Pig ? Stats.PIG_ONE_CM
                : vehicle instanceof AbstractHorse ? Stats.HORSE_ONE_CM
                : vehicle instanceof Strider ? Stats.STRIDER_ONE_CM
                : vehicle instanceof HappyGhast ? Stats.HAPPY_GHAST_ONE_CM
                : vehicle instanceof AbstractNautilus ? Stats.NAUTILUS_ONE_CM
                : null;
            if (stat != null) mob.add(CUSTOM, stat.toString(), cm(dx * dx + dy * dy + dz * dz));
        } catch (RuntimeException e) {
            fail(e);
        }
    }

    public static void jumped(Entity entity) {
        Mob mob = mob(entity);
        if (mob != null && !failed) mob.add(CUSTOM, JUMP, 1);
    }

    /** As Player.causeFallDamage: falls of two blocks or more. */
    public static void fell(Entity entity, double distance) {
        Mob mob = mob(entity);
        if (mob != null && !failed && distance >= 2.0) mob.add(CUSTOM, FALL, Math.round(distance * 100.0));
    }

    /** Health lost, in tenths of a point as the game counts damage, to whoever took it and whoever dealt it. */
    public static void hurt(LivingEntity victim, DamageSource source, float lost) {
        if (failed || !(lost > 0)) return;
        long tenths = Math.round(lost * 10.0);
        Mob taken = mob(victim);
        if (taken != null) taken.add(CUSTOM, DAMAGE_TAKEN, tenths);
        Mob dealt = mob(source.getEntity());
        if (dealt != null && dealt != taken) dealt.add(CUSTOM, DAMAGE_DEALT, tenths);
    }

    /** Something died, a player included: a kill for a named mob that did it, a death for a named mob that it was. */
    public static void died(LivingEntity victim, DamageSource source) {
        guard(() -> {
            Entity killer = source.getEntity();
            if (killer == null) killer = victim.getKillCredit();
            Mob credit = mob(killer);
            if (credit != null && killer != victim) {
                credit.add(CUSTOM, victim instanceof Player ? PLAYER_KILLS : MOB_KILLS, 1);
                credit.add(KILLED, typeId(victim), 1);
            }
            Mob mob = mob(victim);
            if (mob == null || mob.death != null) return;
            mob.add(CUSTOM, DEATHS, 1);
            JsonObject death = new JsonObject();
            death.addProperty("at", System.currentTimeMillis());
            death.addProperty("message", victim.getCombatTracker().getDeathMessage().getString());
            if (killer != null) {
                mob.add(KILLED_BY, typeId(killer), 1);
                JsonObject by = new JsonObject();
                by.addProperty("type", typeId(killer));
                if (killer instanceof Player player) by.addProperty("name", player.getGameProfile().name());
                else if (killer.hasCustomName()) by.addProperty("name", killer.getCustomName().getString());
                death.add("by", by);
            }
            mob.death = death;
            mob.touched = true;
            active.dirty = true;
        });
    }

    /** Its name was set or taken away. Only for a mob already in the world: one coming into it is seen then. */
    public static void named(Entity entity) {
        guard(() -> {
            if (!(entity.level() instanceof ServerLevel level) || level.getEntity(entity.getUUID()) != entity) return;
            if (entity.hasCustomName()) active.track(entity);
            else active.untrack(entity);
        });
    }

    /** The game is about to replace this mob with another kind (Mob.convertTo). */
    public static void converting(Entity from) {
        if (active != null) active.converting = from;
    }

    public static void converted() {
        if (active != null) active.converting = null;
    }

    /** Scooped into a bucket: the bucket carries which record it is. */
    public static void bucketed(Entity entity, ItemStack stack) {
        guard(() -> {
            Mob mob = mob(entity);
            if (mob == null) return;
            CustomData.update(DataComponents.BUCKET_ENTITY_DATA, stack, tag -> tag.putString(BUCKET_KEY, mob.id));
            mob.bucket = true;
            mob.touched = true;
        });
    }

    /** Let out of a bucket, before it is in the world: noted for when it is. */
    public static void unbucketed(Entity entity, CompoundTag tag) {
        guard(() -> tag.getString(BUCKET_KEY).ifPresent(((MobHolder) entity)::liveStats$fromBucket));
    }

    private static void fail(RuntimeException e) {
        if (failed) return;
        failed = true;
        LiveStats.LOG.error("Mob statistics failed, turning them off", e);
    }

    // ---- Following them ----

    private void track(Entity entity) {
        if (!(entity instanceof LivingEntity living) || entity instanceof Player || !entity.hasCustomName() || entity.isRemoved()) return;
        MobHolder holder = (MobHolder) entity;
        Mob mob = holder.liveStats$mob();
        long now = System.currentTimeMillis();
        if (mob == null) {
            UUID uuid = entity.getUUID();
            mob = byUuid.get(uuid);
            if (mob != null && mob.death != null) return;
            if (mob == null) mob = fromBucket(holder.liveStats$fromBucket());
            // Only a living mob converts: a slime's children are made the same way as it dies, and are new mobs.
            if (mob == null && converting != null && converting.isAlive()) {
                mob = mob(converting);
                if (mob != null && mob.death != null) mob = null;
            }
            if (mob == null) {
                if (byId.size() >= MAX_MOBS) {
                    if (!full) LiveStats.LOG.warn("Following {} named mobs already, not adding more", MAX_MOBS);
                    full = true;
                    return;
                }
                mob = new Mob(uuid.toString());
                mob.first = now;
                byId.put(mob.id, mob);
            }
            if (!mob.uuids.contains(uuid)) {
                mob.uuids.add(uuid);
                byUuid.put(uuid, mob);
            }
            holder.liveStats$fromBucket(null);
            // Its old body, if it converted or changed dimension, is no longer it.
            if (mob.entity != null && mob.entity != entity) ((MobHolder) mob.entity).liveStats$mob(null);
            mob.entity = living;
            mob.lastTick = entity.tickCount;
            holder.liveStats$mob(mob);
            mob.loaded = true;
            mob.bucket = false;
            mob.gone = false;
            mob.named = true;
        }
        String type = typeId(entity);
        if (!type.equals(mob.type)) {
            mob.type = type;
            mob.types.add(entry("type", type));
        }
        String name = entity.getCustomName().getString();
        if (!name.equals(mob.name)) {
            mob.name = name;
            mob.names.add(entry("name", name));
        }
        sample(mob);
        mob.touched = true;
        dirty = true;
    }

    private Mob fromBucket(String id) {
        Mob mob = id == null ? null : byId.get(id);
        return mob != null && mob.entity == null && mob.death == null ? mob : null;
    }

    private void untrack(Entity entity) {
        Mob mob = mob(entity);
        if (mob == null) return;
        sample(mob);
        ((MobHolder) entity).liveStats$mob(null);
        mob.entity = null;
        mob.loaded = false;
        mob.named = false;
        mob.seen = System.currentTimeMillis();
        mob.touched = true;
        dirty = true;
    }

    private void unloaded(Entity entity) {
        Mob mob = mob(entity);
        if (mob == null) return;
        ((MobHolder) entity).liveStats$mob(null);
        if (mob.entity != entity) return;
        sample(mob);
        mob.entity = null;
        mob.loaded = false;
        mob.seen = System.currentTimeMillis();
        if (entity.getRemovalReason() == Entity.RemovalReason.DISCARDED && !mob.bucket && mob.death == null) mob.gone = true;
        mob.touched = true;
        dirty = true;
    }

    /** Brings a loaded mob's time, place and health up to date. */
    private void sample(Mob mob) {
        LivingEntity entity = mob.entity;
        if (entity == null) return;
        int tick = entity.tickCount;
        mob.add(CUSTOM, TIME, tick >= mob.lastTick ? tick - mob.lastTick : tick);
        mob.lastTick = tick;
        mob.dim = entity.level().dimension().identifier().toString();
        mob.x = entity.getBlockX();
        mob.y = entity.getBlockY();
        mob.z = entity.getBlockZ();
        mob.health = entity.getHealth();
        mob.maxHealth = entity.getMaxHealth();
        mob.baby = entity.isBaby();
        mob.profession = null;
        mob.tier = 0;
        if (entity instanceof VillagerDataHolder villager) {
            VillagerData data = villager.getVillagerData();
            mob.profession = data.profession().unwrapKey().map(key -> key.identifier().toString()).orElse(null);
            mob.tier = data.level();
        }
        mob.owner = null;
        if (entity instanceof OwnableEntity ownable) {
            EntityReference<LivingEntity> owner = ownable.getOwnerReference();
            if (owner != null) {
                mob.owner = new JsonObject();
                mob.owner.addProperty("uuid", owner.getUUID().toString());
                String name = playerName.apply(owner.getUUID());
                if (name != null) mob.owner.addProperty("name", name);
            }
        }
    }

    // ---- What goes out ----

    /** Once a second: each mob's changes since last time, as one "mobs" event. */
    void publish(List<String> events) {
        if (failed) return;
        JsonObject changes = new JsonObject();
        boolean anyLoaded = false;
        for (Mob mob : byId.values()) {
            if (mob.loaded) {
                anyLoaded = true;
                sample(mob);
            } else if (!mob.touched && mob.changed.isEmpty()) {
                continue;
            }
            JsonObject diff = diff(mob);
            if (diff.size() > 0) changes.add(mob.id, diff);
        }
        if (changes.size() > 0) {
            JsonObject event = new JsonObject();
            event.add("mobs", changes);
            events.add(Hub.event("mobs", event.toString()));
        }
        if ((dirty || anyLoaded) && System.currentTimeMillis() - savedAt >= SAVE_MS) save();
    }

    private JsonObject diff(Mob mob) {
        JsonObject now = info(mob);
        JsonObject diff = new JsonObject();
        for (Map.Entry<String, JsonElement> field : now.entrySet()) {
            if (mob.sent == null || !field.getValue().equals(mob.sent.get(field.getKey()))) diff.add(field.getKey(), field.getValue());
        }
        // A field that has gone (death, owner) goes as null.
        if (mob.sent != null) {
            for (String key : mob.sent.keySet()) if (!now.has(key)) diff.add(key, JsonNull.INSTANCE);
        }
        if (mob.sent == null) {
            diff.add("stats", stats(mob));
        } else if (!mob.changed.isEmpty()) {
            JsonObject stats = new JsonObject();
            mob.changed.forEach((type, keys) -> {
                JsonObject group = new JsonObject();
                Object2LongOpenHashMap<String> counts = mob.stats.get(type);
                for (String key : keys) group.addProperty(key, counts.getLong(key));
                stats.add(type, group);
            });
            diff.add("stats", stats);
        }
        mob.changed.clear();
        mob.sent = now;
        mob.touched = false;
        return diff;
    }

    /** Everything but the statistics. */
    private static JsonObject info(Mob mob) {
        JsonObject json = new JsonObject();
        json.addProperty("id", mob.id);
        json.addProperty("uuid", mob.uuids.isEmpty() ? mob.id : mob.uuids.getLast().toString());
        json.addProperty("name", mob.name);
        json.addProperty("named", mob.named);
        json.add("names", mob.names.deepCopy());
        json.addProperty("type", mob.type);
        json.add("types", mob.types.deepCopy());
        json.addProperty("first", mob.first);
        json.addProperty("seen", mob.seen);
        json.addProperty("loaded", mob.loaded);
        json.addProperty("bucket", mob.bucket);
        json.addProperty("gone", mob.gone);
        if (mob.death != null) json.add("death", mob.death.deepCopy());
        if (mob.owner != null) json.add("owner", mob.owner.deepCopy());
        if (mob.dim != null) {
            json.addProperty("dim", mob.dim);
            JsonArray pos = new JsonArray();
            pos.add(mob.x);
            pos.add(mob.y);
            pos.add(mob.z);
            json.add("pos", pos);
        }
        json.addProperty("health", Math.round(mob.health * 10) / 10.0);
        json.addProperty("maxHealth", Math.round(mob.maxHealth * 10) / 10.0);
        json.addProperty("baby", mob.baby);
        if (mob.profession != null) {
            json.addProperty("profession", mob.profession);
            json.addProperty("tier", mob.tier);
        }
        return json;
    }

    private static JsonObject stats(Mob mob) {
        JsonObject stats = new JsonObject();
        mob.stats.forEach((type, counts) -> {
            JsonObject group = new JsonObject();
            for (Object2LongMap.Entry<String> count : counts.object2LongEntrySet()) group.addProperty(count.getKey(), count.getLongValue());
            stats.add(type, group);
        });
        return stats;
    }

    private static JsonObject full(Mob mob) {
        JsonObject json = info(mob);
        json.add("stats", stats(mob));
        return json;
    }

    /** Every named mob there has been, for a snapshot. Those whose name was taken away are left out. */
    JsonArray snapshot() {
        JsonArray list = new JsonArray();
        for (Mob mob : byId.values()) if (mob.named) list.add(full(mob));
        return list;
    }

    // ---- Keeping them ----

    private void save() {
        savedAt = System.currentTimeMillis();
        dirty = false;
        JsonArray list = new JsonArray();
        for (Mob mob : byId.values()) {
            JsonObject json = full(mob);
            JsonArray uuids = new JsonArray();
            mob.uuids.forEach(uuid -> uuids.add(uuid.toString()));
            json.add("uuids", uuids);
            list.add(json);
        }
        JsonObject saved = new JsonObject();
        saved.addProperty("version", 1);
        saved.add("mobs", list);
        try {
            Files.createDirectories(file.getParent());
            Path temporary = file.resolveSibling(file.getFileName() + ".tmp");
            Files.writeString(temporary, saved.toString());
            Files.move(temporary, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException e) {
            dirty = true;
            LiveStats.LOG.warn("Could not save mob statistics to {}: {}", file, e.toString());
        }
    }

    private void load() {
        if (!Files.isRegularFile(file)) return;
        try {
            JsonObject saved = JsonParser.parseString(Files.readString(file)).getAsJsonObject();
            for (JsonElement element : saved.getAsJsonArray("mobs")) {
                JsonObject json = element.getAsJsonObject();
                Mob mob = new Mob(json.get("id").getAsString());
                for (JsonElement uuid : json.getAsJsonArray("uuids")) {
                    mob.uuids.add(UUID.fromString(uuid.getAsString()));
                    byUuid.put(mob.uuids.getLast(), mob);
                }
                mob.name = json.get("name").getAsString();
                mob.named = json.get("named").getAsBoolean();
                mob.names.addAll(json.getAsJsonArray("names"));
                mob.type = json.get("type").getAsString();
                mob.types.addAll(json.getAsJsonArray("types"));
                mob.first = json.get("first").getAsLong();
                mob.seen = json.get("seen").getAsLong();
                mob.bucket = json.get("bucket").getAsBoolean();
                mob.gone = json.get("gone").getAsBoolean();
                if (json.has("death")) mob.death = json.getAsJsonObject("death");
                if (json.has("owner")) mob.owner = json.getAsJsonObject("owner");
                if (json.has("dim")) {
                    mob.dim = json.get("dim").getAsString();
                    JsonArray pos = json.getAsJsonArray("pos");
                    mob.x = pos.get(0).getAsInt();
                    mob.y = pos.get(1).getAsInt();
                    mob.z = pos.get(2).getAsInt();
                }
                mob.health = json.get("health").getAsFloat();
                mob.maxHealth = json.get("maxHealth").getAsFloat();
                mob.baby = json.get("baby").getAsBoolean();
                if (json.has("profession")) {
                    mob.profession = json.get("profession").getAsString();
                    mob.tier = json.get("tier").getAsInt();
                }
                json.getAsJsonObject("stats").entrySet().forEach(group -> {
                    Object2LongOpenHashMap<String> counts = new Object2LongOpenHashMap<>();
                    group.getValue().getAsJsonObject().entrySet().forEach(count -> counts.put(count.getKey(), count.getValue().getAsLong()));
                    mob.stats.put(group.getKey(), counts);
                });
                mob.sent = info(mob);
                byId.put(mob.id, mob);
            }
            LiveStats.LOG.info("Loaded {} named mobs from {}", byId.size(), file);
        } catch (IOException | RuntimeException e) {
            // Better to start counting afresh than not at all, but keep what was there.
            LiveStats.LOG.error("Could not read {}, starting afresh and keeping it as .broken", file, e);
            try {
                Files.move(file, file.resolveSibling(file.getFileName() + ".broken"), StandardCopyOption.REPLACE_EXISTING);
            } catch (IOException ignored) {
                // Saving over it is the worst case, and the backups have it.
            }
            byId.clear();
            byUuid.clear();
        }
    }
}
