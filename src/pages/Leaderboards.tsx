import { useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { ItemGlyph } from '../components/ItemGlyph'
import { Head } from '../components/Head'
import { Icon } from '../components/Icon'
import { Num } from '../components/Num'
import { Rank } from '../components/Rank'
import { ScrollArea } from '../components/Scrollbar'
import { Notice, PageTitle } from '../components/Section'
import { categories, type Category } from '../lib/categories'
import { entries, findCategory, ranking, total, value, type Stats } from '../lib/data'
import { formatCount, formatStat } from '../lib/format'
import { NotFound } from './NotFound'

export function Leaderboards({ stats }: { stats: Stats }) {
  const category = findCategory(useParams().category ?? 'general')
  if (!category) return <NotFound />
  return (
    <>
      <PageTitle title="Leaderboards">
        <CategoryTabs current={category} to={(c) => `/leaderboards/${c.slug}`} />
      </PageTitle>
      <Board key={category.slug} stats={stats} category={category} />
    </>
  )
}

/**
 * The categories as an even grid of tabs rather than a row: one line on a wide screen, tidy rows
 * of three on a phone, never a sideways scroll.
 */
export function CategoryTabs({ current, to }: { current: Category; to: (category: Category) => string }) {
  return (
    <nav className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 2xl:grid-cols-9" aria-label="Categories">
      {categories.map((c) => (
        <Link
          key={c.slug}
          to={to(c)}
          // On a phone the icon goes above the name, which then has the tab's whole width.
          className="tab flex min-w-0 items-center justify-center gap-1.5 px-1.5 max-sm:flex-col max-sm:gap-1 max-sm:py-1.5 max-sm:text-[13px]"
          aria-current={c.slug === current.slug ? 'page' : undefined}
        >
          <ItemGlyph items={c.icon} className="size-4" />
          <span className="max-w-full truncate">{c.name}</span>
        </Link>
      ))}
    </nav>
  )
}

function Board({ stats, category }: { stats: Stats; category: Category }) {
  const [params] = useSearchParams()
  const [filter, setFilter] = useState('')
  const list = useMemo(() => entries(stats.players, category), [stats.players, category])

  // General mixes units (distances, times, counts), so it has no "all" row to add up.
  const all = 'all' in category ? category.all : undefined
  const hasAll = all !== undefined
  const selected =
    params.get('stat') ?? (hasAll ? null : (list.find((e) => e.id === 'minecraft:play_time') ?? list[0])?.id ?? null)

  const label = (id: string) => stats.label(category.kind, id)
  const shown = list.filter((e) => label(e.id).toLowerCase().includes(filter.trim().toLowerCase()))
  const rows = ranking(stats.players, (p) => (selected ? value(p, category.id, selected) : total(p, category.id)))
  const format = (n: number) => (selected ? formatStat(selected, n) : formatCount(n))
  // Which statistic the numbers are for: choosing another one isn't a live change.
  const slot = `${category.id}/${selected}`
  const top = rows[0]?.value ?? 0

  if (list.length === 0) return <Notice title="Nothing here yet">No player has a {category.name.toLowerCase()} statistic so far.</Notice>

  return (
    <div className="grid gap-4 md:grid-cols-[18rem_1fr]">
      <div className="panel flex flex-col">
        <label className="border-b-2 border-edge p-2">
          <span className="sr-only">Filter statistics</span>
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={`Search ${list.length} statistics`}
            className="w-full border-2 border-edge bg-ground px-2.5 py-1.5 text-sm placeholder:text-faint focus:border-grass focus:outline-none"
          />
        </label>
        <ScrollArea as="ul" className="max-h-72 md:max-h-[calc(100dvh-16rem)]" innerClassName="p-1.5" aria-label="Statistics">
          {all !== undefined && !filter && (
            <StatLink selected={selected === null} search="" label={all} total={list.reduce((s, e) => s + e.n, 0)} format={formatCount} />
          )}
          {shown.map((e) => (
            <StatLink
              key={`${category.id}/${e.id}`}
              selected={selected === e.id}
              search={`?stat=${encodeURIComponent(e.id)}`}
              label={label(e.id)}
              icon={stats.icon(category.kind, e.id)}
              showIcon={hasAll}
              total={e.n}
              format={(n) => formatStat(e.id, n)}
            />
          ))}
          {shown.length === 0 && <li className="p-3 text-sm text-faint">No match</li>}
        </ScrollArea>
      </div>

      <section className="panel flex flex-col gap-4 p-4 sm:p-5" aria-live="polite">
        <header className="flex items-center gap-3">
          {hasAll && selected && <Icon src={stats.icon(category.kind, selected)} className="size-11" />}
          <div className="min-w-0">
            <h2 className="pixel truncate text-2xl">{selected ? label(selected) : all}</h2>
            <p className="text-sm text-dim">
              {category.name} · server total <Num key={slot}>{format(rows.reduce((s, r) => s + r.value, 0))}</Num> ·{' '}
              <Link to={`/activity?cat=${category.slug}&stat=${encodeURIComponent(selected ?? '')}`} className="text-grass hover:underline">
                History
              </Link>
            </p>
          </div>
        </header>
        {rows.length === 0 ? (
          <p className="py-8 text-center text-faint">Nobody has done this yet.</p>
        ) : (
          <ol className="flex flex-col gap-1.5">
            {rows.map((row, i) => (
              <li key={row.player.uuid}>
                <Link
                  to={`/players/${row.player.name}`}
                  className="grid grid-cols-[auto_auto_minmax(0,8rem)_1fr_6.5rem] items-center gap-3 border-2 border-transparent bg-raised px-2.5 py-2 transition-colors hover:border-edge-hi max-sm:grid-cols-[auto_auto_1fr_auto]"
                >
                  <Rank place={i + 1} />
                  <Head player={row.player} className="size-8" />
                  <span className="truncate">{row.player.name}</span>
                  <span className="h-3 bg-ground max-sm:hidden">
                    <span className="blocks block h-full" style={{ width: `${Math.max(2, (row.value / top) * 100)}%` }} />
                  </span>
                  <Num key={slot} className="num text-right text-lg">
                    {format(row.value)}
                  </Num>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}

function StatLink(props: {
  selected: boolean
  search: string
  label: string
  icon?: string
  showIcon?: boolean
  total: number
  format: (n: number) => string
}) {
  return (
    <li>
      <Link
        to={{ search: props.search }}
        aria-current={props.selected ? 'true' : undefined}
        className="flex items-center gap-2.5 border-2 border-transparent px-2 py-1.5 text-sm hover:bg-raised aria-[current]:border-grass aria-[current]:bg-raised"
      >
        {props.showIcon && <Icon src={props.icon} />}
        <span className="min-w-0 flex-1 truncate">{props.label}</span>
        <Num className="text-xs text-faint">{props.format(props.total)}</Num>
      </Link>
    </li>
  )
}
