import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { PerfSample } from './live'

const MINUTE = 60_000

/**
 * What the relay answers at /api/perf: one row per bucket of `step` minutes that had any
 * samples (the server off leaves gaps). Averages, with the worst moment beside each. Tick
 * figures are null for a bucket paused throughout.
 */
export type PerfRow = {
  /** The bucket's first minute, in minutes since 1970. */
  minute: number
  samples: number
  ticking: number
  tps: number | null
  tpsMin: number | null
  mspt: number | null
  msptMax: number | null
  cpu: number
  cpuMax: number
  heap: number
  heapMax: number
  rss: number
  rssMax: number
  gcMs: number
  players: number
  chunks: number
  entities: number
}
export type PerfRange = { step: number; rows: PerfRow[]; since: number | null }

/** 'live' is the last two minutes from the stream, a bar a second; the rest come from the relay. */
export const PERF_PERIODS = [
  { id: 'live', label: 'Last 2 minutes', ms: 2 * MINUTE, step: 0 },
  { id: '1h', label: 'Last hour', ms: 60 * MINUTE, step: 1 },
  { id: '6h', label: 'Last 6 hours', ms: 6 * 60 * MINUTE, step: 5 },
  { id: '24h', label: 'Last 24 hours', ms: 24 * 60 * MINUTE, step: 15 },
  { id: '7d', label: 'Last 7 days', ms: 7 * 24 * 60 * MINUTE, step: 60 },
  { id: '30d', label: 'Last 30 days', ms: 30 * 24 * 60 * MINUTE, step: 360 },
  { id: '90d', label: 'Last 90 days', ms: 90 * 24 * 60 * MINUTE, step: 1440 },
] as const
export type PerfPeriod = (typeof PERF_PERIODS)[number]

/** Green while healthy, gold when strained, redstone when struggling. */
export type Tone = 'good' | 'warn' | 'bad'
export const TONE_COLOUR: Record<Tone, string> = {
  good: 'var(--color-grass)',
  warn: 'var(--color-gold)',
  bad: 'var(--color-redstone)',
}

export type Metric = {
  id: string
  label: string
  /** The live figure, or null when it means nothing just then (tick figures while paused). */
  now: (s: PerfSample) => number | null
  /** How full the tile's meter is, 0 to 1. */
  fill: (s: PerfSample) => number
  tone: (s: PerfSample) => Tone
  /** A short line under the live figure. */
  detail: (s: PerfSample) => string
  /** A bucket's average, and its worst moment. */
  average: (r: PerfRow) => number | null
  worst: (r: PerfRow) => number | null
  /** For the worst moment: the tick rate's worst is its lowest, everything else's its highest. */
  worstIs: 'lowest' | 'highest'
  format: (n: number) => string
  /** The top of the chart's axis, at least. */
  floor: (s: PerfSample | undefined) => number
  /** The axis stops at floor even if a bar goes a little past it (the tick rate catching up). */
  capped?: boolean
}

const decimal = (places: number) => new Intl.NumberFormat('en-GB', { minimumFractionDigits: places, maximumFractionDigits: places })
const one = decimal(1)
const whole = new Intl.NumberFormat('en-GB')
const GIB = 2 ** 30

export const formatTps = (n: number) => one.format(n)
export const formatMs = (n: number) => `${n < 10 ? one.format(n) : whole.format(Math.round(n))} ms`
export const formatPercent = (n: number) => (n < 0.1 ? `${one.format(n * 100)}%` : `${whole.format(Math.round(n * 100))}%`)
export const formatGib = (n: number) => `${one.format(n / GIB)} GiB`
export const formatWhole = (n: number) => whole.format(Math.round(n))

/** The time one tick may take at the target rate: 50 ms at 20 a second. */
const budget = (s: PerfSample) => 1000 / (s.target || 20)
const ratio = (n: number, of: number) => (of > 0 ? Math.min(1, Math.max(0, n / of)) : 0)

export const METRICS: Metric[] = [
  {
    id: 'tps',
    label: 'Tick rate',
    now: (s) => (s.paused ? null : s.tps),
    fill: (s) => (s.paused ? 0 : ratio(s.tps, s.target)),
    tone: (s) => (s.paused || s.tps >= s.target * 0.95 ? 'good' : s.tps >= s.target * 0.75 ? 'warn' : 'bad'),
    detail: (s) => (s.paused ? 'Paused while nobody is on' : `ticks a second, of ${formatTps(s.target)}`),
    average: (r) => r.tps,
    worst: (r) => r.tpsMin,
    worstIs: 'lowest',
    format: formatTps,
    floor: (s) => s?.target ?? 20,
    capped: true,
  },
  {
    id: 'mspt',
    label: 'Tick time',
    now: (s) => (s.paused ? null : s.mspt),
    fill: (s) => (s.paused ? 0 : ratio(s.mspt, budget(s))),
    tone: (s) => (s.paused || s.mspt < budget(s) * 0.6 ? 'good' : s.mspt < budget(s) ? 'warn' : 'bad'),
    detail: (s) => (s.paused ? 'Paused while nobody is on' : `slowest ${formatMs(s.msptMax)} · budget ${formatMs(budget(s))}`),
    average: (r) => r.mspt,
    worst: (r) => r.msptMax,
    worstIs: 'highest',
    format: formatMs,
    floor: (s) => (s ? budget(s) : 50),
  },
  {
    id: 'cpu',
    label: 'CPU',
    now: (s) => s.cpu,
    fill: (s) => s.cpu,
    tone: (s) => (s.cpu < 0.5 ? 'good' : s.cpu < 0.8 ? 'warn' : 'bad'),
    detail: (s) => `about ${one.format(s.cpu * s.cores)} of ${s.cores} threads`,
    average: (r) => r.cpu,
    worst: (r) => r.cpuMax,
    worstIs: 'highest',
    format: formatPercent,
    floor: () => 0.1,
  },
  {
    id: 'memory',
    label: 'Memory',
    now: (s) => s.heapUsed,
    fill: (s) => ratio(s.heapUsed, s.heapMax),
    tone: (s) => (s.heapUsed < s.heapMax * 0.75 ? 'good' : s.heapUsed < s.heapMax * 0.9 ? 'warn' : 'bad'),
    detail: (s) => `of ${formatGib(s.heapMax)} heap · ${formatGib(s.rss)} in all`,
    average: (r) => r.heap,
    worst: (r) => r.heapMax,
    worstIs: 'highest',
    format: formatGib,
    floor: (s) => s?.heapMax ?? GIB,
  },
  {
    id: 'entities',
    label: 'Entities',
    now: (s) => s.entities,
    fill: () => 0,
    tone: () => 'good',
    detail: (s) => (s.players === 0 ? 'Nobody on' : `${s.players === 1 ? '1 player' : `${s.players} players`} on`),
    average: (r) => r.entities,
    worst: (r) => r.entities,
    worstIs: 'highest',
    format: formatWhole,
    floor: () => 10,
  },
  {
    id: 'chunks',
    label: 'Loaded chunks',
    now: (s) => s.chunks,
    fill: () => 0,
    tone: () => 'good',
    detail: (s) => (s.players > 0 ? `about ${formatWhole(s.chunks / s.players)} a player` : 'Nobody on to load more'),
    average: (r) => r.chunks,
    worst: (r) => r.chunks,
    worstIs: 'highest',
    format: formatWhole,
    floor: () => 10,
  },
]

/**
 * Round steps from 0 to max: 1, 2, 2.5 or 5 times a power of ten. A hair over a round number
 * (20.001 ticks a second) doesn't earn a whole extra step.
 */
export function niceTicks(max: number) {
  const rough = (Math.max(max, 1e-9) / 4) * (1 - 1e-3)
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].find((n) => n * magnitude >= rough)! * magnitude
  const count = Math.max(1, Math.ceil(max / step - 1e-3))
  // Rounded so 0.1 + 0.2 doesn't print as 0.30000000000000004.
  return Array.from({ length: count + 1 }, (_, i) => Number((i * step).toPrecision(12)))
}

/** The end of the current minute, moving on once a minute, so the range asked for only changes then. */
export function useMinuteEnd() {
  const end = () => Math.ceil(Date.now() / MINUTE) * MINUTE
  const [to, setTo] = useState(end)
  useEffect(() => {
    const timer = setInterval(() => setTo(end()), 15_000)
    return () => clearInterval(timer)
  }, [])
  return to
}

/** How the server coped over a period, from the relay. Off for the live period, which needs no asking. */
export function usePerfRange(period: PerfPeriod, to: number) {
  const from = to - period.ms
  return useQuery({
    queryKey: ['perf', period.step, from, to],
    enabled: period.step > 0,
    queryFn: async () => {
      const query = new URLSearchParams({ from: String(from), to: String(to - 1), step: String(period.step) })
      const response = await fetch(`/api/perf?${query}`)
      if (!response.ok) throw new Error(`perf: ${response.status}`)
      return { ...((await response.json()) as PerfRange), from, to }
    },
    placeholderData: (previous) => previous,
  })
}

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const seconds = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const dayTime = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

/** A bucket's name: short for the axis, in full for the tooltip. step 0 is a single second. */
export function perfLabel(start: number, step: number, full = false) {
  if (step === 0) return seconds.format(start)
  if (step >= 1440) return full ? weekday.format(start) : day.format(start)
  if (!full) return step >= 360 ? day.format(start) : time.format(start)
  const end = start + step * MINUTE
  return step === 1 ? dayTime.format(start) : `${dayTime.format(start)} to ${time.format(end)}`
}
