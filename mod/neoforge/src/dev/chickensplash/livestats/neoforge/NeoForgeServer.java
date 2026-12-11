package dev.chickensplash.livestats.neoforge;

import dev.chickensplash.livestats.LiveStats;
import dev.chickensplash.livestats.Mobs;
import dev.chickensplash.livestats.Platform;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import net.minecraft.server.level.ServerLevel;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.EventPriority;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.ModList;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.common.NeoForge;
import net.neoforged.neoforge.event.RegisterCommandsEvent;
import net.neoforged.neoforge.event.entity.EntityJoinLevelEvent;
import net.neoforged.neoforge.event.entity.EntityLeaveLevelEvent;
import net.neoforged.neoforge.event.server.ServerAboutToStartEvent;
import net.neoforged.neoforge.event.server.ServerStartedEvent;
import net.neoforged.neoforge.event.server.ServerStoppingEvent;
import net.neoforged.neoforgespi.language.IModInfo;
import net.neoforged.neoforgespi.locating.IModFile;

/**
 * The mod on a NeoForge server: NeoForge's events, passed on to {@link LiveStats}. NeoForge mod
 * ids can't have a dash, so here the mod is live_stats.
 */
@Mod(value = "live_stats", dist = Dist.DEDICATED_SERVER)
public final class NeoForgeServer implements Platform {
    /** The game and the loader, which come as mods of their own here. */
    private static final Set<String> BUILT_IN = Set.of("minecraft", "neoforge");

    public NeoForgeServer(IEventBus modBus) {
        LiveStats mod = new LiveStats(this);
        IEventBus bus = NeoForge.EVENT_BUS;
        // Last, so an entity another mod stops from joining never counts.
        bus.addListener(EventPriority.LOWEST, EntityJoinLevelEvent.class, event -> {
            if (event.getLevel() instanceof ServerLevel) Mobs.entityLoaded(event.getEntity());
        });
        bus.addListener(EntityLeaveLevelEvent.class, event -> {
            if (event.getLevel() instanceof ServerLevel) Mobs.entityUnloaded(event.getEntity());
        });
        // About to start is before the worlds load, as Fabric's "starting" is.
        bus.addListener(ServerAboutToStartEvent.class, event -> mod.starting(event.getServer()));
        bus.addListener(ServerStartedEvent.class, event -> mod.started(event.getServer()));
        bus.addListener(ServerStoppingEvent.class, event -> mod.stopping());
        bus.addListener(RegisterCommandsEvent.class, event -> mod.commands(event.getDispatcher()));
    }

    @Override
    public String name() {
        return "NeoForge";
    }

    @Override
    public boolean loaded(String id) {
        return ModList.get().isLoaded(id);
    }

    @Override
    public List<Mod> mods() {
        return ModList.get().getMods().stream()
            .filter(mod -> !BUILT_IN.contains(mod.getModId()))
            .filter(mod -> mod.getOwningFile().getFile().getType() == IModFile.Type.MOD)
            // Mods nested in another mod's jar, as Fabric's are left out.
            .filter(mod -> mod.getOwningFile().getFile().getDiscoveryAttributes().parent() == null)
            .map(NeoForgeServer::describe)
            .toList();
    }

    private static Mod describe(IModInfo mod) {
        String authors = mod.getConfig().<String>getConfigElement("authors").orElse("");
        String icon = mod.getConfig().<String>getConfigElement("iconFile").or(mod::getLogoFile).orElse(null);
        IModFile file = mod.getOwningFile().getFile();
        return new Mod(mod.getModId(), mod.getDisplayName(), mod.getVersion().toString(), mod.getDescription(),
            Arrays.stream(authors.split(",")).map(String::trim).filter(name -> !name.isEmpty()).toList(),
            Stream.of(mod.getModURL().map(Object::toString).orElse(null)).toList(),
            // NeoForge doesn't say which side a mod is for: like most mods, both.
            "universal",
            icon == null ? null : () -> file.getContents().containsFile(icon) ? file.getContents().readFile(icon) : null);
    }
}
