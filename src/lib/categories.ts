/** Which lang keys and icons a category's entries use. */
export type Kind = 'stat' | 'item' | 'entity'

export type Category = (typeof categories)[number]

// The sections of the in-game Statistics screen, in its order.
export const categories = [
  { id: 'minecraft:custom', slug: 'general', name: 'General', kind: 'stat', icon: ['compass'] },
  { id: 'minecraft:mined', slug: 'mined', all: 'Everything mined', name: 'Mined', kind: 'item', icon: ['diamond_pickaxe'] },
  { id: 'minecraft:broken', slug: 'broken', all: 'Everything broken', name: 'Broken', kind: 'item', icon: ['damaged_anvil'] },
  { id: 'minecraft:crafted', slug: 'crafted', all: 'Everything crafted', name: 'Crafted', kind: 'item', icon: ['crafting_table'] },
  { id: 'minecraft:used', slug: 'used', all: 'Everything used', name: 'Used', kind: 'item', icon: ['flint_and_steel'] },
  { id: 'minecraft:picked_up', slug: 'picked-up', all: 'Everything picked up', name: 'Picked up', kind: 'item', icon: ['hopper'] },
  { id: 'minecraft:dropped', slug: 'dropped', all: 'Everything dropped', name: 'Dropped', kind: 'item', icon: ['dropper'] },
  { id: 'minecraft:killed', slug: 'killed', all: 'Every mob killed', name: 'Mobs killed', kind: 'entity', icon: ['iron_sword'] },
  { id: 'minecraft:killed_by', slug: 'killed-by', all: 'Every death to a mob', name: 'Killed by', kind: 'entity', icon: ['skeleton_skull', 'bone'] },
] as const satisfies readonly { id: string; slug: string; all?: string; name: string; kind: Kind; icon: readonly string[] }[]
