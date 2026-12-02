import { useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { ActivityList } from '../components/Activity'
import { BarChart, type Series } from '../components/BarChart'
import { Num } from '../components/Num'
import { Section } from '../components/Section'
import { categories } from '../lib/categories'
import { entries, findCategory, type Stats } from '../lib/data'
import { formatCount, formatStat } from '../lib/format'
import { PERIODS, axisTicks, bucketLabel, bucketStart, bucketsBetween, useGains, type By } from '../lib/history'
import { useLive, type Activity } from '../lib/live'

const HOUR = 3_600_000
const PAGE = 50
const FIELD = 'border-2 border-edge bg-ground px-2.5 py-1.5 text-sm focus:border-grass focus:outline-none'

// One hue per player, in this order, and the same player always gets the same one. Checked
// against the panel colour for colour-blind separation; a ninth player and beyond share grey.
const HUES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
const OTHERS: Series = { id: 'others', name: 'Everyone else', colour: '#6b6f77' }

export function ActivityPage({ stats }: { stats: Stats }) {
  return (
    <>
      <History stats={stats} />
      <Feed stats={stats} />
    </>
  )
}

/** The end of the current hour: whole hours, so the question asked only changes once an hour. */
function useHourEnd() {
  const end = () => Math.ceil(Date.now() / HOUR) * HOUR
  const [to, setTo] = useState(end)
  useEffect(() => {
    const timer = setInterval(() => setTo(end()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return to
}

/** How much of one statistic was gained in each hour, day or week, player by player. */
function History({ stats }: { stats: Stats }) {
  const [params, setParams] = useSearchParams()
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const set = (changes: Record<string, string>) => setParams({ ...Object.fromEntries(params), ...changes }, { replace: true })

  const category = findCategory(params.get('cat') ?? undefined) ?? categories[0]
  const all = 'all' in category ? category.all : undefined
  const list = useMemo(() => entries(stats.players, category), [stats.players, category])
  // General has no "everything" (its numbers are in different units), so it starts on play time.
  const key = params.get('stat') ?? (all ? '' : 'minecraft:play_time')
  const period = PERIODS.find((p) => p.id === params.get('period')) ?? PERIODS[1]
  const by = (period.by as readonly By[]).find((b) => b === params.get('by')) ?? period.by[0]

  const to = useHourEnd()
  const asked = period.ms === Infinity ? 0 : to - period.ms
  const { data, isError } = useGains(category.id, key, asked, to)

  const label = key ? stats.label(category.kind, key) : all!
  const format = (n: number) => (key ? formatStat(key, n) : formatCount(n))

  const chart = useMemo(() => {
    if (!data) return null
    const from = period.ms === Infinity ? data.since : asked
    const starts = bucketsBetween(from, to - 1, by)
    const index = new Map(starts.map((start, i) => [start, i]))

    // By uuid, not by rank, so nobody changes colour when the order of play time does.
    const everyone = [...stats.players].sort((a, b) => a.uuid.localeCompare(b.uuid))
    const present = new Set(data.hours.map(([, uuid]) => uuid))
    const series: Series[] = everyone
      .map((player, slot) => ({ id: player.uuid, name: player.name, colour: HUES[slot] }))
      .filter((s) => present.has(s.id) && s.colour)
    const column = new Map(series.map((s, i) => [s.id, i]))
    if ([...present].some((uuid) => !column.has(uuid))) series.push(OTHERS)

    const bars = starts.map((start) => ({
      label: bucketLabel(start, by),
      title: bucketLabel(start, by, true),
      values: series.map(() => 0),
      marked: false,
    }))
    const totals = series.map(() => 0)
    for (const [hour, uuid, amount] of data.hours) {
      const bar = bars[index.get(bucketStart(hour * HOUR, by)) ?? -1]
      const s = column.get(uuid) ?? series.length - 1
      if (!bar) continue
      totals[s] += amount
      if (!hidden.has(series[s].id)) bar.values[s] += amount
    }
    for (const hour of data.caughtUp) {
      const bar = bars[index.get(bucketStart(hour * HOUR, by)) ?? -1]
      if (bar) bar.marked = true
    }
    const tallest = Math.max(0, ...bars.map((bar) => bar.values.reduce((sum, n) => sum + n, 0)))
    return { series, bars, totals, ticks: axisTicks(key, tallest), marked: bars.some((bar) => bar.marked) }
  }, [data, asked, to, by, period.ms, stats.players, hidden, key])

  const total = chart ? chart.totals.reduce((sum, n, i) => (hidden.has(chart.series[i].id) ? sum : sum + n), 0) : 0
  const toggle = (id: string) => setHidden((now) => new Set(now.has(id) ? [...now].filter((x) => x !== id) : [...now, id]))

  return (
    <Section title="History">
      <div className="panel flex flex-col gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap gap-2">
          <label>
            <span className="sr-only">Category</span>
            <select className={FIELD} value={category.slug} onChange={(e) => set({ cat: e.target.value, stat: '' })}>
              {categories.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0">
            <span className="sr-only">Statistic</span>
            <select className={`${FIELD} max-w-full`} value={key} onChange={(e) => set({ stat: e.target.value })}>
              {all && <option value="">{all}</option>}
              {list.map((e) => (
                <option key={e.id} value={e.id}>
                  {stats.label(category.kind, e.id)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Period</span>
            <select className={FIELD} value={period.id} onChange={(e) => set({ period: e.target.value, by: '' })}>
              {PERIODS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Each bar is</span>
            <select className={FIELD} value={by} onChange={(e) => set({ by: e.target.value })}>
              {period.by.map((b) => (
                <option key={b} value={b}>
                  Per {b}
                </option>
              ))}
            </select>
          </label>
        </div>

        {isError ? (
          <p className="py-10 text-center text-sm text-faint">Couldn't load the history. Try again in a minute.</p>
        ) : !chart ? (
          <p className="py-10 text-center text-sm text-faint">Loading…</p>
        ) : (
          <>
            <p className="text-sm text-dim">
              <Num key={`${category.id}/${key}/${period.id}`} className="num mr-2 text-3xl text-ink">
                {format(total)}
              </Num>
              {label} · {period.label.toLowerCase()}
            </p>

            {chart.series.length === 0 ? (
              <p className="py-10 text-center text-sm text-faint">Nothing recorded for this in the period.</p>
            ) : (
              <>
                <BarChart bars={chart.bars} series={chart.series} ticks={chart.ticks} format={format} />
                <ul className="flex flex-wrap gap-1.5" aria-label="Players shown">
                  {chart.series.map((s, i) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        aria-pressed={!hidden.has(s.id)}
                        onClick={() => toggle(s.id)}
                        className="flex items-center gap-2 border-2 border-edge bg-raised px-2 py-1 text-sm transition-colors hover:border-edge-hi aria-[pressed=false]:opacity-45"
                      >
                        <svg width="10" height="10" aria-hidden>
                          <rect width="10" height="10" rx="2" fill={s.colour} />
                        </svg>
                        {s.name}
                        <span className="num text-dim">{format(chart.totals[i])}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <details className="text-sm">
                  <summary className="cursor-pointer text-dim hover:text-ink">Show as a table</summary>
                  <div className="mt-2 max-h-80 overflow-auto">
                    <table className="w-full text-left">
                      <thead className="text-xs text-dim">
                        <tr>
                          <th className="py-1 pr-3 font-normal">When</th>
                          {chart.series.map((s) => (
                            <th key={s.id} className="px-2 py-1 text-right font-normal">
                              {s.name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {chart.bars.map((bar) => (
                          <tr key={bar.title} className="border-t border-edge">
                            <th className="py-1 pr-3 font-normal whitespace-nowrap">{bar.title}</th>
                            {bar.values.map((n, i) => (
                              <td key={chart.series[i].id} className="num px-2 py-1 text-right">
                                {n > 0 ? format(n) : ''}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </>
            )}

            <p className="text-xs text-faint">
              Recording since {bucketLabel(data!.since, 'hour', true)}: the game only keeps totals, so nothing earlier can be shown.
              {chart.marked && ' ▲ includes what was gained while the site had lost sight of the server.'}
            </p>
          </>
        )}
      </div>
    </Section>
  )
}

/** The whole feed: the latest rows as they happen, and older ones from the relay on request. */
function Feed({ stats }: { stats: Stats }) {
  const live = useLive()
  const [player, setPlayer] = useState('')
  const older = useInfiniteQuery({
    queryKey: ['activity', player],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const query = new URLSearchParams({ limit: String(PAGE) })
      if (pageParam) query.set('before', String(pageParam))
      if (player) query.set('player', player)
      const response = await fetch(`/api/activity?${query}`)
      if (!response.ok) throw new Error(`activity: ${response.status}`)
      return (await response.json()) as { rows: Activity[] }
    },
    getNextPageParam: (last) => (last.rows.length === PAGE ? last.rows.at(-1)!.id : undefined),
    staleTime: Infinity,
  })

  // What the stream holds is the freshest copy of a row, so it wins where both have it.
  const rows = useMemo(() => {
    const byId = new Map<number, Activity>()
    for (const page of older.data?.pages ?? []) for (const row of page.rows) byId.set(row.id, row)
    for (const row of live?.activity ?? []) if (!player || row.uuid === player) byId.set(row.id, row)
    return [...byId.values()].sort((a, b) => b.id - a.id)
  }, [older.data, live?.activity, player])

  return (
    <Section
      title="Everything that happened"
      aside={
        <label>
          <span className="sr-only">Whose activity</span>
          <select className={FIELD} value={player} onChange={(e) => setPlayer(e.target.value)}>
            <option value="">All players</option>
            {[...stats.players]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((p) => (
                <option key={p.uuid} value={p.uuid}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
      }
    >
      <ActivityList rows={rows} stats={stats} empty={older.isPending ? 'Loading…' : 'Nothing recorded yet.'} />
      {older.hasNextPage && (
        <button
          type="button"
          onClick={() => older.fetchNextPage()}
          disabled={older.isFetchingNextPage}
          className="tab self-center disabled:opacity-50"
        >
          {older.isFetchingNextPage ? 'Loading…' : 'Load older'}
        </button>
      )}
    </Section>
  )
}
