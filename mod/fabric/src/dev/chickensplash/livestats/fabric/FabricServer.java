package dev.chickensplash.livestats.fabric;

import dev.chickensplash.livestats.LiveStats;
import dev.chickensplash.livestats.Mobs;
import dev.chickensplash.livestats.Platform;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import net.fabricmc.api.DedicatedServerModInitializer;
import net.fabricmc.fabric.api.command.v2.CommandRegistrationCallback;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerEntityEvents;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerLifecycleEvents;
import net.fabricmc.loader.api.FabricLoader;
import net.fabricmc.loader.api.ModContainer;
import net.fabricmc.loader.api.metadata.ModMetadata;
import net.fabricmc.loader.api.metadata.ModOrigin;
import net.fabricmc.loader.api.metadata.Person;

/** The mod on a Fabric server: Fabric API's events, passed on to {@link LiveStats}. */
public final class FabricServer implements DedicatedServerModInitializer, Platform {
    @Override
    public void onInitializeServer() {
        LiveStats mod = new LiveStats(this);
        ServerEntityEvents.ENTITY_LOAD.register((entity, level) -> Mobs.entityLoaded(entity));
        ServerEntityEvents.ENTITY_UNLOAD.register((entity, level) -> Mobs.entityUnloaded(entity));
        ServerLifecycleEvents.SERVER_STARTING.register(mod::starting);
        ServerLifecycleEvents.SERVER_STARTED.register(mod::started);
        ServerLifecycleEvents.SERVER_STOPPING.register(server -> mod.stopping());
        CommandRegistrationCallback.EVENT.register((dispatcher, context, selection) -> mod.commands(dispatcher));
    }

    @Override
    public String name() {
        return "Fabric";
    }

    @Override
    public boolean loaded(String id) {
        return FabricLoader.getInstance().isModLoaded(id);
    }

    @Override
    public List<Mod> mods() {
        return FabricLoader.getInstance().getAllMods().stream()
            .filter(mod -> mod.getContainingMod().isEmpty())
            .filter(mod -> !mod.getMetadata().getType().equals("builtin"))
            // Fabric Loader comes from a jar of its own, not as "builtin" like the game and Java.
            .filter(mod -> !mod.getMetadata().getId().equals("fabricloader"))
            .filter(mod -> mod.getOrigin().getKind() == ModOrigin.Kind.PATH)
            .map(FabricServer::describe)
            .toList();
    }

    private static Mod describe(ModContainer mod) {
        ModMetadata meta = mod.getMetadata();
        Optional<Path> icon = meta.getIconPath(64).flatMap(mod::findPath);
        return new Mod(meta.getId(), meta.getName(), meta.getVersion().getFriendlyString(), meta.getDescription(),
            meta.getAuthors().stream().map(Person::getName).toList(),
            java.util.stream.Stream.of("homepage", "sources").map(key -> meta.getContact().get(key).orElse(null)).toList(),
            meta.getEnvironment().name().toLowerCase(),
            icon.isEmpty() ? null : () -> read(icon.get()));
    }

    private static byte[] read(Path path) throws IOException {
        return Files.isRegularFile(path) ? Files.readAllBytes(path) : null;
    }
}
