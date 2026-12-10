import { useAssets } from '../lib/data'

/**
 * For operators on the Settings page: whether the site has the game's item pictures, in plain
 * words, and how to make them. The mod can't come with them (they're Mojang's), so they're made
 * once from someone's own game with the same mod. Without them items are flat textures (from a
 * Minecraft client jar on the server, such as BlueMap's) or empty squares.
 */
export function ItemPictures() {
  const { data } = useAssets()
  if (!data) return null
  const missing = data.missing ?? []
  const state = data.jar.rendered ? (missing.length ? 'missing' : 'ready') : data.icons.item.length ? 'flat' : 'none'
  const examples = missing.slice(0, 3).map((id) => data.labels.item[id] ?? id)

  return (
    <section
      aria-labelledby="item-pictures"
      className={`panel flex flex-col gap-3 p-5 ${state === 'ready' ? '' : 'border-gold/50!'}`}
    >
      <div>
        <h2 id="item-pictures" className={`pixel text-xl font-medium ${state === 'ready' ? '' : 'text-gold'}`}>
          {state === 'ready' ? 'Item pictures' : 'Item pictures need setting up'}
        </h2>
        <p className="text-sm text-dim">
          {state === 'ready' && 'All set: every item has its picture. Only you, as an operator, see this.'}
          {state === 'none' && 'Items show as empty squares for now. '}
          {state === 'flat' && 'Items show as simple flat pictures for now, and blocks don’t look 3D. '}
          {state === 'missing' &&
            `${missing.length} ${missing.length === 1 ? 'item has' : 'items have'} no picture (${examples.join(', ')}${missing.length > examples.length ? ', …' : ''}), probably because ${missing.length === 1 ? 'it was' : 'they were'} added in a Minecraft update. `}
          {state !== 'ready' &&
            'Minecraft’s pictures can’t come with this mod, so you make them once from your own game. It takes a few minutes. Only you, as an operator, see this.'}
        </p>
      </div>
      {state !== 'ready' && (
        <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-dim marker:text-faint">
          <li>
            Put this mod (the same file as on the server) and Fabric API in your own game’s <code className="text-ink">mods</code>{' '}
            folder, then start the game.
          </li>
          <li>
            Join any world, press <kbd className="pixel text-ink">Esc</kbd> and click{' '}
            <b className="text-ink">Export icons</b> at the bottom of the menu. Wait until it says it’s done.
          </li>
          <li>
            In your game folder you’ll find a new folder called <code className="text-ink">live-stats-icons</code>.
          </li>
          <li>
            Copy it to the server, into <code className="text-ink">config/live-stats</code>, and rename it to{' '}
            <code className="text-ink">icons</code>
            {state === 'missing' && ' (replace the old one)'}.
          </li>
          <li>Come back here in about ten minutes: this box will say it’s all set.</li>
        </ol>
      )}
    </section>
  )
}
