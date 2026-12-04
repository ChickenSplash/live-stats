import { useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { BarChart, type Bar } from '../components/BarChart'
import { Num } from '../components/Num'
import { Notice, PageTitle, Section } from '../components/Section'
import { Select } from '../components/Select'
import { Tile } from '../components/Tile'
import { useFeed, usePerf, type PerfSample } from '../lib/live'
import { uptimeFor, useUptime } from '../lib/uptime'
import {
  METRICS,
  PERF_PERIODS,
  TONE_COLOUR,
  niceTicks,
  perfLabel,
  useMinuteEnd,
  usePerfRange,
  type Metric,
  type PerfPeriod,
  type PerfRow,
} from '../lib/perf'

const MINUTE = 60_000
/** The accent, as a colour SVG's fill attribute takes (it can't read CSS variables). */
const GRASS = '#6fcf4b'

/** How the server is coping: live figures from the stream, and how it has gone over time from the relay. */
export function PerformancePage() {
  const [params, setParams] = useSearchParams()
  const set = (changes: Record<string, string>) => setParams({ ...Object.fromEntries(params), ...changes }, { replace: true })
  const metric = METRICS.find((m) => m.id === params.get('metric')) ?? METRICS[0]
  const period = PERF_PERIODS.find((p) => p.id === params.get('period')) ?? PERF_PERIODS[1]

  const { live, failed } = useFeed()
  const samples = usePerf()
  const latest = samples.at(-1)

  return (
    <>
      <PageTitle title="Performance" aside={<ServerState state={failed ? null : !live ? undefined : !live.online ? 'off' : latest?.paused ? 'paused' : 'running'} />} />

      {!latest ? (
        <Notice title={failed ? "Couldn't reach the site's relay" : live && !live.online ? 'The server is offline' : 'Waiting for the server…'}>
          {live && !live.online
            ? 'Live figures come back with it. Everything recorded while it was up is still below.'
            : 'Live figures arrive once a second while the server is up.'}
        </Notice>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" aria-label="Live figures">
          {METRICS.map((m) => (
            <li key={m.id} className="grid">
              <LiveTile metric={m} sample={latest} pressed={m.id === metric.id} onPress={() => set({ metric: m.id })} />
            </li>
          ))}
        </ul>
      )}

      <Section title="Over time">
        <div className="panel flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex flex-wrap gap-2">
            <Select
              label="Showing"
              value={metric.id}
              options={METRICS.map((m) => ({ value: m.id, label: m.label }))}
              onChange={(id) => set({ metric: id })}
            />
            <Select
              label="Period"
              value={period.id}
              options={PERF_PERIODS.map((p) => ({ value: p.id, label: p.label }))}
              onChange={(id) => set({ period: id })}
            />
          </div>
          {period.step === 0 ? <LiveChart metric={metric} samples={samples} /> : <RangeChart metric={metric} period={period} latest={latest} />}
        </div>
      </Section>
    </>
  )
}

const STATE = {
  running: { label: 'Server running', dot: 'live-dot bg-grass', note: 'Live figures once a second' },
  paused: { label: 'Server paused', dot: 'bg-gold', note: 'Nobody on, so the game waits' },
  off: { label: 'Server off', dot: 'bg-redstone', note: 'Back when it starts' },
}

/** Running, paused or off, at a glance. null: the relay can't be reached; undefined: not known yet. */
function ServerState({ state }: { state: keyof typeof STATE | null | undefined }) {
  if (state === undefined) return null
  const shown = state === null ? { label: 'No connection', dot: 'bg-faint', note: 'Trying again' } : STATE[state]
  return (
    <span role="status" className="flex items-center gap-2.5 border-2 border-edge bg-panel px-3 py-1.5 text-sm">
      <span className={`size-2.5 ${shown.dot}`} aria-hidden />
      <span className="pixel">{shown.label}</span>
      <span className="text-dim max-sm:hidden">{shown.note}</span>
    </span>
  )
}

function LiveTile({ metric, sample, pressed, onPress }: { metric: Metric; sample: PerfSample; pressed: boolean; onPress: () => void }) {
  const now = metric.now(sample)
  const hasMeter = metric.id !== 'entities' && metric.id !== 'chunks'
  return (
    <Tile
      label={metric.label}
      value={now === null ? 'Paused' : metric.format(now)}
      detail={metric.detail(sample)}
      meter={hasMeter ? { fill: metric.fill(sample), colour: TONE_COLOUR[metric.tone(sample)] } : undefined}
      pressed={pressed}
      onPress={onPress}
    />
  )
}

/** The last two minutes, a bar a second, as the stream brings them. */
function LiveChart({ metric, samples }: { metric: Metric; samples: PerfSample[] }) {
  if (samples.length === 0) return <p className="py-10 text-center text-sm text-faint">Nothing yet: the server is offline.</p>
  const bars: Bar[] = samples.map((s) => ({
    label: perfLabel(s.at, 0),
    title: perfLabel(s.at, 0, true),
    values: [metric.now(s) ?? 0],
    uptime: s.paused ? { running: 0, paused: 1, off: 0 } : { running: 1, paused: 0, off: 0 },
  }))
  const values = samples.map((s) => metric.now(s)).filter((n): n is number => n !== null)
  return (
    <Chart
      metric={metric}
      bars={bars}
      average={values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null}
      worst={values.length ? (metric.worstIs === 'lowest' ? Math.min(...values) : Math.max(...values)) : null}
      latest={samples.at(-1)}
    />
  )
}

/** A longer period from the relay, a bar per bucket of minutes. */
function RangeChart({ metric, period, latest }: { metric: Metric; period: PerfPeriod; latest: PerfSample | undefined }) {
  const to = useMinuteEnd()
  const { data, isError } = usePerfRange(period, to)
  const size = period.step * MINUTE
  const from = Math.floor((to - period.ms) / size) * size
  const { data: uptime } = useUptime(from, to, period.step, period.step > 0)

  const chart = useMemo(() => {
    if (!data || data.step !== period.step) return null
    const byMinute = new Map(data.rows.map((row) => [row.minute, row]))
    const bars: Bar[] = []
    const shown: PerfRow[] = []
    const starts: number[] = []
    // Every bucket in the period, empty ones (the server off) included, lined up as the relay
    // lines them up: whole steps since 1970.
    for (let start = Math.floor(data.from / size) * size; start < data.to; start += size) {
      const row = byMinute.get(start / MINUTE)
      const average = row ? metric.average(row) : null
      if (row) shown.push(row)
      starts.push(start)
      bars.push({
        label: perfLabel(start, period.step),
        title: perfLabel(start, period.step, true),
        values: [average ?? 0],
      })
    }
    const states = uptimeFor(uptime, starts, data.to, (ms) => Math.floor(ms / size) * size)
    if (states) bars.forEach((bar, i) => (bar.uptime = states[i]))
    // The period's average, weighting each bucket by how many samples went into it.
    let sum = 0
    let weight = 0
    let worst: number | null = null
    for (const row of shown) {
      const average = metric.average(row)
      const w = metric.id === 'tps' || metric.id === 'mspt' ? row.ticking : row.samples
      if (average !== null && w > 0) {
        sum += average * w
        weight += w
      }
      const bad = metric.worst(row)
      if (bad !== null) worst = worst === null ? bad : metric.worstIs === 'lowest' ? Math.min(worst, bad) : Math.max(worst, bad)
    }
    return { bars, average: weight > 0 ? sum / weight : null, worst, empty: shown.length === 0 }
  }, [data, metric, period.step, size, uptime])

  if (isError) return <p className="py-10 text-center text-sm text-faint">Couldn't load the history. Try again in a minute.</p>
  if (!chart) return <p className="py-10 text-center text-sm text-faint">Loading…</p>
  if (chart.empty) return <p className="py-10 text-center text-sm text-faint">Nothing recorded in this period.</p>
  return <Chart metric={metric} bars={chart.bars} average={chart.average} worst={chart.worst} latest={latest} />
}

function Chart(props: { metric: Metric; bars: Bar[]; average: number | null; worst: number | null; latest: PerfSample | undefined }) {
  const { metric, bars, average, worst, latest } = props
  // A tick rate briefly over 20 while catching up after lag shouldn't stretch the axis to 30.
  const tallest = metric.capped ? metric.floor(latest) : Math.max(metric.floor(latest), ...bars.map((bar) => bar.values[0]))
  return (
    <>
      <p className="text-sm text-dim">
        {average === null ? (
          'Server paused throughout'
        ) : (
          <>
            <Num key={metric.id} className="num mr-2 text-3xl text-ink">
              {metric.format(average)}
            </Num>
            average {metric.label.toLowerCase()}
            {worst !== null && ` · ${metric.worstIs} ${metric.format(worst)}`}
          </>
        )}
      </p>
      <BarChart bars={bars} series={[{ id: metric.id, name: metric.label, colour: GRASS }]} ticks={niceTicks(tallest)} format={metric.format} />
    </>
  )
}
