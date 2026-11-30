/** Which lang keys and icons a category's entries use. */
export type Kind = 'stat' | 'item' | 'entity'

export type Category = (typeof categories)[number]

// The sections of the in-game Statistics screen, in its order.
export const categories = [
  { id: 'minecraft:custom', slug: 'general', name: 'General', kind: 'stat' },
  { id: 'minecraft:mined', slug: 'mined', all: 'Everything mined', name: 'Mined', kind: 'item' },
  { id: 'minecraft:broken', slug: 'broken', all: 'Everything broken', name: 'Broken', kind: 'item' },
  { id: 'minecraft:crafted', slug: 'crafted', all: 'Everything crafted', name: 'Crafted', kind: 'item' },
  { id: 'minecraft:used', slug: 'used', all: 'Everything used', name: 'Used', kind: 'item' },
  { id: 'minecraft:picked_up', slug: 'picked-up', all: 'Everything picked up', name: 'Picked up', kind: 'item' },
  { id: 'minecraft:dropped', slug: 'dropped', all: 'Everything dropped', name: 'Dropped', kind: 'item' },
  { id: 'minecraft:killed', slug: 'killed', all: 'Every mob killed', name: 'Mobs killed', kind: 'entity' },
  { id: 'minecraft:killed_by', slug: 'killed-by', all: 'Every death to a mob', name: 'Killed by', kind: 'entity' },
] as const satisfies readonly { id: string; slug: string; all?: string; name: string; kind: Kind }[]
