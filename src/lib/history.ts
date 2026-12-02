import { useQuery } from '@tanstack/react-query'
import { unit } from './format'
import { playersNow, type Player } from './live'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** What the relay answers at /api/history: [hour since 1970, player uuid, amount gained]. */
export type Gains = { hours: [number, string, number][]; caughtUp: number[]; since: number; estimatedBefore?: number }

export const PERIODS = [
  { id: '24h', label: 'Last 24 hours', ms: DAY, by: ['hour'] },
  { id: '7d', label: 'Last 7 days', ms: 7 * DAY, by: ['hour', 'day'] },
  { id: '30d', label: 'Last 30 days', ms: 30 * DAY, by: ['day', 'week'] },
  { id: '90d', label: 'Last 90 days', ms: 90 * DAY, by: ['week', 'day'] },
  { id: 'all', label: 'Since recording began', ms: Infinity, by: ['week', 'day'] },
] as const satisfies readonly { id: string; label: string; ms: number; by: readonly By[] }[]

export type By = 'hour' | 'day' | 'week'
export type Period = (typeof PERIODS)[number]

/** A player's total for one statistic, or for a whole type when key is empty. */
export function totalOf(player: Player, type: string, key: string) {
  const of = player.stats[type] ?? {}
  return key ? (of[key] ?? 0) : Object.values(of).reduce((sum, n) => sum + n, 0)
}

/**
 * Hourly gains per player for one statistic, or for a whole type when key is empty. With them
 * comes what everyone's total stood at when the answer arrived, so whatever the stream adds
 * after that can be drawn straight away instead of waiting for the next time this asks.
 */
export function useGains(type: string, key: string, from: number, to: number) {
  return useQuery({
    queryKey: ['history', type, key, from, to],
    queryFn: async () => {
      const query = new URLSearchParams({ type, from: String(from), to: String(to) })
      if (key) query.set('key', key)
      const response = await fetch(`/api/history?${query}`)
      if (!response.ok) throw new Error(`history: ${response.status}`)
      const gains = (await response.json()) as Gains
      const base = Object.fromEntries(playersNow().map((p) => [p.uuid, totalOf(p, type, key)]))
      return { ...gains, type, key, base }
    },
    // The current hour keeps filling.
    refetchInterval: 60_000,
    placeholderData: (previous) => previous,
  })
}

/** The start, in the viewer's own time zone, of the hour, day or week (Monday) a moment falls in. */
export function bucketStart(ms: number, by: By) {
  const date = new Date(ms)
  if (by === 'hour') return date.setMinutes(0, 0, 0)
  date.setHours(0, 0, 0, 0)
  if (by === 'week') date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  return date.getTime()
}

/** Every bucket from one moment to another, empty ones included. */
export function bucketsBetween(from: number, to: number, by: By) {
  const starts: number[] = []
  const date = new Date(bucketStart(from, by))
  while (date.getTime() <= to) {
    starts.push(date.getTime())
    // By the calendar rather than by adding hours, so days stay whole across clock changes.
    if (by === 'hour') date.setTime(date.getTime() + HOUR)
    else date.setDate(date.getDate() + (by === 'week' ? 7 : 1))
  }
  return starts
}

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

/** A bucket's name: short for the axis, in full for the tooltip and the table. */
export function bucketLabel(start: number, by: By, full = false) {
  if (by === 'hour') return full ? `${weekday.format(start)}, ${time.format(start)}` : time.format(start)
  if (by === 'week') return full ? `Week of ${day.format(start)}` : day.format(start)
  return full ? weekday.format(start) : day.format(start)
}

/**
 * Round steps for an axis that reaches max, in the unit the statistic is shown in: hours or
 * minutes for times, kilometres or metres for distances, hearts for damage.
 */
export function axisTicks(id: string, max: number) {
  const size = { time: max >= 2 * 72_000 ? 72_000 : 1_200, distance: max >= 200_000 ? 100_000 : 100, damage: 20, count: 1 }[unit(id)]
  const rough = Math.max(max / size / 4, 1e-9)
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = Math.max([1, 2, 5, 10].find((n) => n * magnitude >= rough)! * magnitude, size === 1 ? 1 : 0)
  const count = Math.max(1, Math.ceil(max / size / step))
  return Array.from({ length: count + 1 }, (_, i) => i * step * size)
}
