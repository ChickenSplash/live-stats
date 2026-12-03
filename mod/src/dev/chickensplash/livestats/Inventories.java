package dev.chickensplash.livestats;

import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import net.minecraft.core.HolderLookup;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtAccounter;
import net.minecraft.nbt.NbtIo;
import net.minecraft.nbt.NbtOps;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.Style;
import net.minecraft.resources.RegistryOps;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.TooltipFlag;

/**
 * What a player carries: the 36 inventory slots ("0" to "35", the hotbar being 0 to 8), the armour
 * and the offhand ("head", "chest", "legs", "feet", "offhand"), which hotbar slot is in hand, and
 * health, food, level and how far through it (progress, 0 to 1). Each item goes out with its tooltip as the game would show it, in
 * English and with its colours, so the site needs to know nothing of enchantments or potions.
 *
 * <pre>
 * { "selected": 0, "health": 20, "maxHealth": 20, "food": 20, "level": 30, "progress": 0.5,
 *   "slots": { "0": { "id": "minecraft:diamond_sword", "count": 1, "damage": 3, "maxDamage": 1561,
 *                     "glint": true, "tooltip": [[{"text": "Diamond Sword", "colour": "#55ffff"}], ...] } } }
 * </pre>
 *
 * Empty slots are left out. Changes go out as the same shape holding only the slots that changed,
 * an emptied one as null.
 */
final class Inventories {
    private static final EquipmentSlot[] EQUIPMENT = {EquipmentSlot.HEAD, EquipmentSlot.CHEST, EquipmentSlot.LEGS, EquipmentSlot.FEET, EquipmentSlot.OFFHAND};
    private static final int SLOTS = 36;

    private Inventories() {}

    /** What has been sent of an online player's inventory: copies, to compare against. */
    static final class Sent {
        final Map<String, ItemStack> slots = new HashMap<>();
        JsonObject state = new JsonObject();
    }

    /** Every slot of an online player, as sent and as it is now. */
    private static Map<String, ItemStack> slots(ServerPlayer player) {
        Map<String, ItemStack> slots = new HashMap<>();
        List<ItemStack> items = player.getInventory().getNonEquipmentItems();
        for (int i = 0; i < Math.min(SLOTS, items.size()); i++) slots.put(String.valueOf(i), items.get(i));
        for (EquipmentSlot slot : EQUIPMENT) slots.put(slot.getName(), player.getItemBySlot(slot));
        return slots;
    }

    private static JsonObject state(ServerPlayer player) {
        JsonObject state = new JsonObject();
        state.addProperty("selected", player.getInventory().getSelectedSlot());
        state.addProperty("health", Math.round(player.getHealth() * 10) / 10.0);
        state.addProperty("maxHealth", Math.round(player.getMaxHealth() * 10) / 10.0);
        state.addProperty("food", player.getFoodData().getFoodLevel());
        state.addProperty("level", player.experienceLevel);
        state.addProperty("progress", Math.round(player.experienceProgress * 100) / 100.0);
        return state;
    }

    /**
     * The whole inventory of a player just seen joining, or only what changed since {@code sent}
     * (null when nothing did). Either way {@code sent} is brought up to date.
     */
    static JsonObject changes(ServerPlayer player, Sent sent, boolean whole, HolderLookup.Provider registries) {
        JsonObject slots = new JsonObject();
        Item.TooltipContext context = Item.TooltipContext.of(registries);
        slots(player).forEach((slot, stack) -> {
            ItemStack before = sent.slots.getOrDefault(slot, ItemStack.EMPTY);
            if (!whole && ItemStack.matches(before, stack)) return;
            sent.slots.put(slot, stack.copy());
            if (!stack.isEmpty()) slots.add(slot, item(stack, context, player));
            else if (!whole) slots.add(slot, JsonNull.INSTANCE);
        });
        JsonObject state = state(player);
        if (!whole && slots.size() == 0 && state.equals(sent.state)) return null;
        sent.state = state;
        JsonObject json = state.deepCopy();
        json.add("slots", slots);
        return json;
    }

    /** Folds changes into a whole inventory. */
    static void apply(JsonObject whole, JsonObject changes) {
        JsonObject slots = whole.getAsJsonObject("slots");
        if (slots == null) whole.add("slots", slots = new JsonObject());
        for (var entry : changes.entrySet()) {
            if (!entry.getKey().equals("slots")) whole.add(entry.getKey(), entry.getValue());
        }
        for (var entry : changes.getAsJsonObject("slots").entrySet()) {
            if (entry.getValue().isJsonNull()) slots.remove(entry.getKey());
            else slots.add(entry.getKey(), entry.getValue());
        }
    }

    /** A player who isn't on, from what the server saved of them: null if there's nothing usable. */
    static JsonObject saved(Path file, HolderLookup.Provider registries) throws IOException {
        CompoundTag tag = NbtIo.readCompressed(file, NbtAccounter.unlimitedHeap());
        RegistryOps<net.minecraft.nbt.Tag> ops = registries.createSerializationContext(NbtOps.INSTANCE);
        Item.TooltipContext context = Item.TooltipContext.of(registries);
        JsonObject slots = new JsonObject();
        tag.getListOrEmpty("Inventory").compoundStream().forEach(entry -> {
            int slot = entry.getByteOr("Slot", (byte) -1);
            if (slot < 0 || slot >= SLOTS) return;
            stack(entry, ops).ifPresent(stack -> slots.add(String.valueOf(slot), item(stack, context, null)));
        });
        CompoundTag equipment = tag.getCompoundOrEmpty("equipment");
        for (EquipmentSlot slot : EQUIPMENT) {
            equipment.getCompound(slot.getName())
                .flatMap(entry -> stack(entry, ops))
                .ifPresent(stack -> slots.add(slot.getName(), item(stack, context, null)));
        }
        JsonObject json = new JsonObject();
        json.addProperty("selected", tag.getIntOr("SelectedItemSlot", 0));
        json.addProperty("health", Math.round(tag.getFloatOr("Health", 20) * 10) / 10.0);
        // Not saved as such: the usual, which only effects and modded attributes change.
        json.addProperty("maxHealth", 20);
        json.addProperty("food", tag.getIntOr("foodLevel", 20));
        json.addProperty("level", tag.getIntOr("XpLevel", 0));
        json.addProperty("progress", Math.round(tag.getFloatOr("XpP", 0) * 100) / 100.0);
        json.add("slots", slots);
        return json;
    }

    private static Optional<ItemStack> stack(CompoundTag tag, RegistryOps<net.minecraft.nbt.Tag> ops) {
        return ItemStack.CODEC.parse(ops, tag).result().filter(stack -> !stack.isEmpty());
    }

    private static JsonObject item(ItemStack stack, Item.TooltipContext context, ServerPlayer player) {
        JsonObject json = new JsonObject();
        json.addProperty("id", String.valueOf(net.minecraft.core.registries.BuiltInRegistries.ITEM.getKey(stack.getItem())));
        json.addProperty("count", stack.getCount());
        if (stack.isDamageableItem()) {
            json.addProperty("damage", stack.getDamageValue());
            json.addProperty("maxDamage", stack.getMaxDamage());
        }
        if (stack.hasFoil()) json.addProperty("glint", true);
        JsonArray tooltip = new JsonArray();
        for (Component line : stack.getTooltipLines(context, player, TooltipFlag.NORMAL)) tooltip.add(line(line));
        json.add("tooltip", tooltip);
        return json;
    }

    /** A line of text as runs of one style each: {"text", "colour" if any, "italic" if so}. */
    private static JsonArray line(Component component) {
        JsonArray runs = new JsonArray();
        component.visit((style, text) -> {
            if (text.isEmpty()) return Optional.empty();
            String colour = style.getColor() == null ? null : String.format("#%06x", style.getColor().getValue() & 0xFFFFFF);
            JsonObject last = runs.isEmpty() ? null : runs.get(runs.size() - 1).getAsJsonObject();
            if (last != null && same(last, colour, style)) {
                last.addProperty("text", last.get("text").getAsString() + text);
                return Optional.empty();
            }
            JsonObject run = new JsonObject();
            run.addProperty("text", text);
            if (colour != null) run.addProperty("colour", colour);
            if (style.isItalic()) run.addProperty("italic", true);
            runs.add(run);
            return Optional.empty();
        }, Style.EMPTY);
        return runs;
    }

    private static boolean same(JsonObject run, String colour, Style style) {
        String before = run.has("colour") ? run.get("colour").getAsString() : null;
        return java.util.Objects.equals(before, colour) && run.has("italic") == style.isItalic();
    }
}
