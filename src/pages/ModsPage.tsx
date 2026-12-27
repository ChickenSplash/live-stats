import { Icon } from '../components/Icon'
import { Notice, PageTitle, Section } from '../components/Section'
import { datapackIcon, modIcon, useDatapacks, useGameVersion, useMods, type Datapack, type ServerMod } from '../lib/mods'
import { useSite, type ClientMod } from '../lib/site'

/**
 * The mods the server runs, as the live-stats mod found them at start, with those players need
 * in their own game too marked (an operator says which, on the Settings page), then any mods the
 * operators recommend for players' own games. Beside the title, the game version the server
 * runs. Below the mods, the server's data packs.
 */
export function ModsPage() {
  const { data: mods, isPending, isError } = useMods()
  const { data: datapacks } = useDatapacks()
  const { data: minecraft } = useGameVersion()
  const site = useSite().data
  const needed = new Set(site?.needed ?? [])
  const recommended = site?.clientMods ?? []
  const forPlayers = mods?.filter((mod) => needed.has(mod.id)) ?? []

  let list
  if (isPending) list = <Notice title="Loading mods…" />
  else if (isError) list = <Notice title="Couldn't load the mods">Try again in a minute.</Notice>
  else if (mods.length === 0) list = <Notice title="No mods listed yet">The server lists its mods each time it starts.</Notice>
  else {
    list = (
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {mods.map((mod) => (
          <li key={mod.id}>
            <ModCard mod={mod} needed={needed.has(mod.id)} />
          </li>
        ))}
      </ul>
    )
  }

  return (
    <>
      <PageTitle
        title="Mods"
        aside={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-faint">
            {minecraft && (
              <span className="border border-grass-dim bg-grass-dim/25 px-2 py-0.5 text-grass">Minecraft {minecraft}</span>
            )}
            {mods && mods.length > 0 && <span>{mods.length} on the server</span>}
          </div>
        }
      />
      {forPlayers.length > 0 && (
        <div className="panel flex flex-col gap-2 border-grass-dim p-4">
          <p className="pixel text-lg">To play here</p>
          <p className="text-sm text-dim">
            Install {forPlayers.length === 1 ? 'this' : 'these'} in your own game too:{' '}
            {forPlayers.map((mod, i) => (
              <span key={mod.id}>
                {i > 0 && (i === forPlayers.length - 1 ? ' and ' : ', ')}
                {mod.url ? (
                  <a href={mod.url} target="_blank" rel="noreferrer noopener" className="text-grass hover:underline">
                    {mod.name}
                  </a>
                ) : (
                  <span className="text-ink">{mod.name}</span>
                )}
              </span>
            ))}
            .
          </p>
        </div>
      )}
      <Section title="On the server">{list}</Section>
      {datapacks && datapacks.length > 0 && (
        <Section title="Data packs">
          <p className="-mt-1 text-sm text-dim">
            Part of the world: nothing to install, they come with the server.
          </p>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {datapacks.map((pack) => (
              <li key={pack.id}>
                <DatapackCard pack={pack} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {recommended.length > 0 && (
        <Section title="Recommended for your game">
          <p className="-mt-1 text-sm text-dim">Not needed to play, but worth having.</p>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {recommended.map((mod, i) => (
              <li key={i}>
                <Recommended mod={mod} />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  )
}

function ModCard({ mod, needed }: { mod: ServerMod; needed: boolean }) {
  // Every part a fixed height (one line for the name, three for the description, one for the
  // footer), so the cards are all the same size whatever each mod says about itself. The whole
  // description is still there, for a hover and for screen readers.
  return (
    <article className="panel flex h-full flex-col gap-2 p-3" title={mod.description || undefined}>
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon src={modIcon(mod)} className="size-12" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-baseline gap-x-2">
            <h3 className="pixel min-w-0 truncate text-xl">{mod.name}</h3>
            <span className="num max-w-[45%] shrink-0 truncate text-xs text-faint">{mod.version}</span>
          </div>
          <p className="line-clamp-3 h-15 text-sm/5 text-dim">{mod.description}</p>
        </div>
      </div>
      {/* The bottom line runs the card's full width, from under the icon. */}
      <div className="flex h-6 min-w-0 items-center gap-x-3 text-xs text-faint">
        {needed && (
          <span className="shrink-0 border border-grass-dim bg-grass-dim/25 px-1.5 py-0.5 text-grass">Needed in your game</span>
        )}
        <span className="min-w-0 flex-1 truncate">{mod.authors.length > 0 && `by ${mod.authors.join(', ')}`}</span>
        {mod.url && (
          <a href={mod.url} target="_blank" rel="noreferrer noopener" className="shrink-0 text-grass hover:underline">
            Website ↗
          </a>
        )}
      </div>
    </article>
  )
}

function DatapackCard({ pack }: { pack: Datapack }) {
  // The same shape as a mod's card, so the two lists line up.
  return (
    <article className={`panel flex h-full flex-col gap-2 p-3 ${pack.enabled ? '' : 'opacity-60'}`} title={pack.description || undefined}>
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon src={datapackIcon(pack)} className="size-12" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="pixel min-w-0 truncate text-xl">{pack.name}</h3>
          <p className="line-clamp-3 h-15 text-sm/5 text-dim">{pack.description}</p>
        </div>
      </div>
      <div className="flex h-6 min-w-0 items-center gap-x-3 text-xs text-faint">
        {!pack.enabled && <span className="shrink-0 border border-edge px-1.5 py-0.5">Switched off</span>}
        {pack.source === 'game' && <span className="shrink-0">Built into the game</span>}
      </div>
    </article>
  )
}

function Recommended({ mod }: { mod: ClientMod }) {
  // The same idea as the server's mods: a line for the name, two for the note, one for the link.
  return (
    <article className="panel flex h-full flex-col gap-1 p-3" title={mod.note || undefined}>
      <h3 className="pixel truncate text-xl">{mod.name}</h3>
      <p className="line-clamp-2 h-10 text-sm/5 text-dim">{mod.note}</p>
      <div className="flex h-6 items-center text-xs">
        {mod.url && (
          <a href={mod.url} target="_blank" rel="noreferrer noopener" className="text-grass hover:underline">
            Get it ↗
          </a>
        )}
      </div>
    </article>
  )
}
