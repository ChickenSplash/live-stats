import { Icon } from '../components/Icon'
import { Notice, PageTitle, Section } from '../components/Section'
import { modIcon, useMods, type ServerMod } from '../lib/mods'
import { useSite, type ClientMod } from '../lib/site'

/**
 * The mods the server runs, as the live-stats mod found them at start, with those players need
 * in their own game too marked (an operator says which, on the Settings page), then any mods the
 * operators recommend for players' own games.
 */
export function ModsPage() {
  const { data: mods, isPending, isError } = useMods()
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
      <PageTitle title="Mods" aside={mods && mods.length > 0 && <span className="text-sm text-faint">{mods.length} on the server</span>} />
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
  return (
    <article className="panel flex h-full gap-3 p-3">
      <Icon src={modIcon(mod)} className="size-12" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 className="pixel min-w-0 truncate text-xl">{mod.name}</h3>
          <span className="num truncate text-xs text-faint">{mod.version}</span>
        </div>
        {needed && (
          <span className="self-start border border-grass-dim bg-grass-dim/25 px-1.5 py-0.5 text-xs text-grass">
            Also needed in your game
          </span>
        )}
        {mod.description && <p className="line-clamp-3 text-sm text-dim">{mod.description}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-x-3 pt-1 text-xs text-faint">
          {mod.authors.length > 0 && <span className="min-w-0 truncate">by {mod.authors.join(', ')}</span>}
          {mod.url && (
            <a href={mod.url} target="_blank" rel="noreferrer noopener" className="text-grass hover:underline">
              Website ↗
            </a>
          )}
        </div>
      </div>
    </article>
  )
}

function Recommended({ mod }: { mod: ClientMod }) {
  return (
    <article className="panel flex h-full flex-col gap-1 p-3">
      <h3 className="pixel truncate text-xl">{mod.name}</h3>
      {mod.note && <p className="text-sm text-dim">{mod.note}</p>}
      {mod.url && (
        <a href={mod.url} target="_blank" rel="noreferrer noopener" className="mt-auto pt-1 text-xs text-grass hover:underline">
          Get it ↗
        </a>
      )}
    </article>
  )
}
