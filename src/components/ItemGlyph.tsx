import { iconUrl, useAssets } from '../lib/data'

/**
 * A small item icon for a tab or menu entry: the first of `items` the site has an icon for.
 * Some items only have one once the game's own renderings are in (player heads, chests, skulls:
 * the game draws those in code), so a plainer stand-in can follow them. An empty space of the
 * same size until the icons arrive, so the text beside it doesn't shift.
 */
export function ItemGlyph({ items, className = 'size-5' }: { items: readonly string[]; className?: string }) {
  const { data: assets } = useAssets()
  const item = items.find((name) => assets?.icons.item.includes(`minecraft:${name}`))
  return (
    <span className={`shrink-0 ${className}`} aria-hidden>
      {item && <img src={iconUrl('item', `minecraft:${item}`, assets)} alt="" className="size-full" />}
    </span>
  )
}
