package dev.chickensplash.livestats.mixin;

import dev.chickensplash.livestats.LiveStats;
import java.util.function.Function;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.network.chat.ChatType;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.PlayerChatMessage;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.players.PlayerList;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Chat going out to everyone, players leaving and data packs reloading: the same places Fabric
 * API's message and connection events hook, here so that NeoForge (which has no such chat
 * events) works the same.
 */
@Mixin(PlayerList.class)
public abstract class PlayerListMixin {
    @Inject(method = "broadcastChatMessage(Lnet/minecraft/network/chat/PlayerChatMessage;Lnet/minecraft/server/level/ServerPlayer;Lnet/minecraft/network/chat/ChatType$Bound;)V",
        at = @At("HEAD"))
    private void liveStats$chat(PlayerChatMessage message, ServerPlayer sender, ChatType.Bound params, CallbackInfo ci) {
        LiveStats.chatMessage(message, sender, params);
    }

    @Inject(method = "broadcastChatMessage(Lnet/minecraft/network/chat/PlayerChatMessage;Lnet/minecraft/commands/CommandSourceStack;Lnet/minecraft/network/chat/ChatType$Bound;)V",
        at = @At("HEAD"))
    private void liveStats$command(PlayerChatMessage message, CommandSourceStack source, ChatType.Bound params, CallbackInfo ci) {
        LiveStats.commandMessage(message, params);
    }

    @Inject(method = "broadcastSystemMessage(Lnet/minecraft/network/chat/Component;Ljava/util/function/Function;Z)V",
        at = @At("HEAD"))
    private void liveStats$system(Component message, Function<ServerPlayer, Component> perPlayer, boolean overlay, CallbackInfo ci) {
        LiveStats.systemMessage(message, overlay);
    }

    @Inject(method = "remove", at = @At("HEAD"))
    private void liveStats$leaving(ServerPlayer player, CallbackInfo ci) {
        LiveStats.leaving(((PlayerList) (Object) this).getServer(), player);
    }

    /** Only after a reload that worked, once the new data packs are in. */
    @Inject(method = "reloadResources", at = @At("TAIL"))
    private void liveStats$reloaded(CallbackInfo ci) {
        LiveStats.reloaded(((PlayerList) (Object) this).getServer());
    }
}
