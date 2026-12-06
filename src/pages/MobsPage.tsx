import { useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { Icon } from '../components/Icon'
import { ItemGlyph } from '../components/ItemGlyph'
import { Num } from '../components/Num'
import { Notice, PageTitle } from '../components/Section'
import { Tile } from '../components/Tile'
import { categories } from '../lib/categories'
import { humanise, type NamedMob, type Stats } from '../lib/data'
import { byUnitThenValue, formatAgo, formatCount, formatDistance, formatStat, formatTicks } from '../lib/format'
import { NotFound } from './NotFound'

/*
 * Named mobs, from the live-stats mod: their statistics are kept the way the game keeps a
 * player's, so the pages mirror the player pages. Mobs → one kind of mob → one mob.
 */

const TIME = 'live-stats:time_active'
const TIERS = ['Novice', 'Apprentice', 'Journeyman', 'Expert', 'Master']
const DIMENSIONS: Record<string, string> = {
  'minecraft:overworld': 'Overworld',
  'minecraft:the_nether': 'Nether',
  'minecraft:the_end': 'The End',
}

/** "minecraft:villager" ⇄ "villager", for addresses. */
const slug = (type: string) => type.slice(type.indexOf(':') + 1)
const custom = (mob: NamedMob, id: string) => mob.stats['minecraft:custom']?.[id] ?? 0
const distance = (mob: NamedMob) =>
  Object.entries(mob.stats['minecraft:custom'] ?? {})
    .filter(([id]) => id.endsWith('_one_cm'))
    .reduce((sum, [, n]) => sum + n, 0)
const alive = (mob: NamedMob) => !mob.death && !mob.gone

/** Active ones first, then the living, then the dead; most time active first within each. */
function byLiveliness(a: NamedMob, b: NamedMob) {
  const rank = (mob: NamedMob) => (mob.loaded ? 0 : alive(mob) ? 1 : 2)
  return rank(a) - rank(b) || custom(b, TIME) - custom(a, TIME)
}

/** Where a mob is in its life, in a few words. */
function status(mob: NamedMob) {
  if (mob.death) return `Died ${formatAgo(new Date(mob.death.at))}`
  if (mob.gone) return `Left the world ${formatAgo(new Date(mob.seen))}`
  if (mob.bucket) return 'In a bucket'
  if (mob.loaded) return 'Active now'
  return mob.seen ? `Seen ${formatAgo(new Date(mob.seen))}` : 'Not seen yet'
}

function StatusDot({ mob }: { mob: NamedMob }) {
  if (mob.death) return <span className="size-2 shrink-0 bg-redstone" title="Dead" />
  if (!mob.loaded) return null
  return <span className="live-dot size-2 shrink-0 bg-grass" title="Active now" />
}

function Search({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <label>
      <span className="sr-only">{placeholder}</span>
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full border-2 border-edge bg-ground px-2.5 py-1.5 text-sm placeholder:text-faint focus:border-grass focus:outline-none sm:w-64"
      />
    </label>
  )
}

/** Every kind of mob someone has named, most named first. */
export function MobsPage({ stats }: { stats: Stats }) {
  const [filter, setFilter] = useState('')
  const kinds = new Map<string, NamedMob[]>()
  for (const mob of stats.mobs) kinds.set(mob.type, [...(kinds.get(mob.type) ?? []), mob])
  const wanted = filter.trim().toLowerCase()
  const shown = [...kinds]
    .filter(([type, mobs]) => stats.label('entity', type).toLowerCase().includes(wanted) || mobs.some((m) => m.name.toLowerCase().includes(wanted)))
    .sort(([a, x], [b, y]) => y.length - x.length || stats.label('entity', a).localeCompare(stats.label('entity', b)))

  return (
    <>
      <PageTitle
        title="Mobs"
        aside={stats.mobs.length > 0 && <Search value={filter} onChange={setFilter} placeholder={`Search ${stats.mobs.length} named mobs`} />}
      />
      {stats.mobs.length === 0 ? (
        <Notice title="No named mobs yet">Put a name tag on a mob and it shows up here, with its statistics from then on.</Notice>
      ) : shown.length === 0 ? (
        <Notice title="No match" />
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map(([type, mobs]) => {
            const living = mobs.filter(alive).length
            const active = mobs.filter((m) => m.loaded).length
            return (
              <li key={type}>
                <Link to={`/mobs/${slug(type)}`} className="panel flex items-center gap-3 p-3 transition-colors hover:border-edge-hi">
                  <Icon src={stats.icon('entity', type)} className="size-12" />
                  <span className="min-w-0 flex-1">
                    <span className="pixel block truncate text-xl">{stats.label('entity', type)}</span>
                    <span className="block truncate text-xs text-faint">{mobs.map((m) => m.name).join(', ')}</span>
                  </span>
                  <span className="text-right">
                    <Num className="num block">{formatCount(mobs.length)}</Num>
                    <span className="block text-xs whitespace-nowrap text-faint">
                      {active > 0 ? `${active} active` : `${living} alive`}
                    </span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

/** A mob at a glance: its icon, name, where it is in life, time active and distance. Opens its page. */
function MobCard({ mob, stats }: { mob: NamedMob; stats: Stats }) {
  return (
    <Link
      to={`/mobs/${slug(mob.type)}/${mob.id}`}
      className={`panel flex items-center gap-3 p-3 transition-colors hover:border-edge-hi ${alive(mob) ? '' : 'opacity-60'}`}
    >
      <Icon src={stats.icon('entity', mob.type)} className="size-12" />
      <span className="min-w-0 flex-1">
        <span className="pixel flex items-center gap-2 text-xl">
          <span className="truncate">{mob.name}</span>
          <StatusDot mob={mob} />
        </span>
        <span className="block truncate text-xs text-faint">{status(mob)}</span>
      </span>
      <span className="text-right">
        <Num className="num block">{formatTicks(custom(mob, TIME))}</Num>
        <span className="block text-xs text-faint">
          <Num>{formatDistance(distance(mob))}</Num>
        </span>
      </span>
    </Link>
  )
}

/** Every named mob of one kind: as it is now, so one converted since shows under its new kind. */
export function MobTypePage({ stats }: { stats: Stats }) {
  const type = `minecraft:${useParams().type}`
  const [filter, setFilter] = useState('')
  const mobs = stats.mobs.filter((mob) => mob.type === type).sort(byLiveliness)
  if (mobs.length === 0) return <NotFound what="named mob" />
  const shown = mobs.filter((mob) => mob.name.toLowerCase().includes(filter.trim().toLowerCase()))

  return (
    <>
      <PageTitle
        title={stats.label('entity', type)}
        aside={mobs.length > 3 && <Search value={filter} onChange={setFilter} placeholder={`Search ${mobs.length} names`} />}
      >
        <Link to="/mobs" className="w-fit text-sm text-dim hover:text-ink">
          ← All mobs
        </Link>
      </PageTitle>
      {shown.length === 0 ? (
        <Notice title="No match" />
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((mob) => (
            <li key={mob.id}>
              <MobCard mob={mob} stats={stats} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

export function MobPage({ stats }: { stats: Stats }) {
  const id = useParams().id
  const mob = stats.mobs.find((m) => m.id === id)
  if (!mob) return <NotFound what="named mob" />
  return <MobProfile key={mob.id} stats={stats} mob={mob} />
}

function MobProfile({ stats, mob }: { stats: Stats; mob: NamedMob }) {
  const [params] = useSearchParams()
  const [filter, setFilter] = useState('')
  // Only the categories a mob can have, and of those only the ones it has.
  const tabs = categories.filter((c) => ['minecraft:custom', 'minecraft:killed', 'minecraft:killed_by'].includes(c.id) && mob.stats[c.id])
  const category = tabs.find((c) => c.slug === params.get('tab')) ?? tabs[0]

  const kind = stats.label('entity', mob.type)
  const profession = mob.profession && mob.profession !== 'minecraft:none' ? humanise(mob.profession) : undefined
  const describe = [
    mob.baby ? `Baby ${kind.toLowerCase()}` : kind,
    profession && `${TIERS[(mob.tier ?? 1) - 1] ?? ''} ${profession}`.trim(),
    mob.owner && `owned by ${mob.owner.name ?? 'someone'}`,
  ]
    .filter(Boolean)
    .join(' · ')

  const headlines = [
    { label: 'Time active', value: formatTicks(custom(mob, TIME)) },
    { label: 'Distance travelled', value: formatDistance(distance(mob)) },
    { label: 'Jumps', value: formatCount(custom(mob, 'minecraft:jump')) },
    { label: 'Mobs killed', value: formatCount(custom(mob, 'minecraft:mob_kills') + custom(mob, 'minecraft:player_kills')) },
    { label: 'Damage taken', value: formatStat('minecraft:damage_taken', custom(mob, 'minecraft:damage_taken')) },
  ]

  const label = (entry: string) => (category ? stats.label(category.kind, entry) : entry)
  const rows = category
    ? Object.entries(mob.stats[category.id] ?? {})
        .map(([entry, n]) => ({ id: entry, n }))
        .filter(({ id, n }) => n > 0 && label(id).toLowerCase().includes(filter.trim().toLowerCase()))
        .sort(byUnitThenValue)
    : []

  return (
    <>
      <section className="panel flex flex-wrap items-center gap-5 p-5 sm:p-6">
        <Icon src={stats.icon('entity', mob.type)} className="size-20 border-2 sm:size-24" />
        <div className="min-w-0 flex-1">
          <h1 className="pixel flex items-center gap-3 text-4xl font-bold sm:text-5xl">
            <span className="truncate">{mob.name}</span>
            <StatusDot mob={mob} />
          </h1>
          <p className="mt-1 text-sm text-dim">
            <Link to={`/mobs/${slug(mob.type)}`} className="hover:text-ink">
              {describe}
            </Link>
          </p>
          <p className="mt-0.5 text-sm text-faint">
            {status(mob)}
            {mob.first > 0 && ` · named ${formatAgo(new Date(mob.first))}`}
          </p>
        </div>
      </section>

      {mob.death && (
        <section className="panel flex items-center gap-3 border-redstone/60 p-4">
          <ItemGlyph items={['skeleton_skull', 'bone']} className="size-6" />
          <p className="min-w-0 flex-1">
            <span className="block">{mob.death.message}</span>
            <span className="block text-xs text-faint">{new Date(mob.death.at).toLocaleString('en-GB')}</span>
          </p>
        </section>
      )}

      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {headlines.map((h) => (
          <li key={h.label} className="grid">
            <Tile label={h.label} value={h.value} slot={mob.id} />
          </li>
        ))}
        <li className="grid">
          <Tile
            label="Health"
            value={mob.death ? 'Dead' : `${Math.round(mob.health * 10) / 20} ♥`}
            slot={mob.id}
            detail={!mob.death && `of ${Math.round(mob.maxHealth * 10) / 20} ♥`}
            meter={mob.death ? undefined : { fill: mob.maxHealth > 0 ? mob.health / mob.maxHealth : 0, colour: 'var(--color-redstone)' }}
          />
        </li>
      </ul>

      <div className="grid gap-2 md:grid-cols-2">
        {mob.pos && mob.dim && (
          <Fact title={mob.loaded ? 'Where it is' : 'Where it was last'}>
            {DIMENSIONS[mob.dim] ?? humanise(mob.dim)} · <span className="num">{mob.pos.join(', ')}</span>
          </Fact>
        )}
        {mob.names.length > 1 && (
          <Fact title="Names">{mob.names.map((n) => n.name).join(' → ')}</Fact>
        )}
        {mob.types.length > 1 && (
          <Fact title="Has been">{mob.types.map((t) => stats.label('entity', t.type)).join(' → ')}</Fact>
        )}
      </div>

      {category ? (
        <section className="flex flex-col gap-3">
          <nav className="grid grid-cols-3 gap-1.5 sm:max-w-xl" aria-label="Categories">
            {tabs.map((c) => (
              <Link
                key={c.slug}
                to={`?tab=${c.slug}`}
                replace
                className="tab flex min-w-0 items-center justify-center gap-1.5 px-1.5 max-sm:flex-col max-sm:gap-1 max-sm:py-1.5 max-sm:text-[13px]"
                aria-current={c.slug === category.slug ? 'page' : undefined}
              >
                <ItemGlyph items={c.icon} className="size-4" />
                <span className="max-w-full truncate">{c.name}</span>
              </Link>
            ))}
          </nav>
          <div className="panel flex flex-col gap-3 p-3 sm:p-4">
            <label>
              <span className="sr-only">Filter statistics</span>
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={`Search ${category.name.toLowerCase()}`}
                className="w-full border-2 border-edge bg-ground px-2.5 py-1.5 text-sm placeholder:text-faint focus:border-grass focus:outline-none sm:max-w-xs"
              />
            </label>
            {rows.length === 0 ? (
              <Notice title={filter ? 'No match' : 'Nothing yet'} />
            ) : (
              <ul className="grid gap-1.5 md:grid-cols-2">
                {rows.map(({ id, n }) => (
                  <li key={id} className="flex items-center gap-3 border-2 border-transparent bg-raised px-2.5 py-1.5">
                    {category.kind !== 'stat' && <Icon src={stats.icon(category.kind, id)} className="size-7" />}
                    <span className="min-w-0 flex-1 truncate text-sm">{label(id)}</span>
                    <Num key={`${mob.id}/${category.id}`} className="num">
                      {formatStat(id, n)}
                    </Num>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : (
        <Notice title="Nothing yet">Its statistics start when it's next in a loaded part of the world.</Notice>
      )}
    </>
  )
}

function Fact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="panel flex flex-col gap-0.5 px-4 py-3">
      <span className="text-xs text-dim">{title}</span>
      <span className="text-sm">{children}</span>
    </div>
  )
}
