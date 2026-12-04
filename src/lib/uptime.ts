import { useQuery } from '@tanstack/react-query'
import type { Uptime } from '../components/BarChart'

const MINUTE = 60_000

/** What the relay answers at /api/uptime: [first minute since 1970, seconds running, seconds paused] per bucket it was up in. */
type UptimeRange = { step: number; rows: [number, number, number][]; since: number | null }

/** Whether the server was running, paused or off between two times, in buckets of `step` minutes. */
export function useUptime(from: number, to: number, step: number, enabled = true) {
  return useQuery({
    queryKey: ['uptime', step, from, to],
    enabled,
    queryFn: async () => {
      const query = new URLSearchParams({ from: String(from), to: String(to - 1), step: String(step) })
      const response = await fetch(`/api/uptime?${query}`)
      if (!response.ok) throw new Error(`uptime: ${response.status}`)
      return (await response.json()) as UptimeRange
    },
    refetchInterval: 60_000,
    placeholderData: (previous) => previous,
  })
}

/**
 * Adds the relay's buckets up into the chart's, each starting at one of `starts` (oldest first)
 * and running to the next, the last to `end`. Time not running or paused was off; time still
 * to come counts as nothing.
 */
export function uptimeFor(range: UptimeRange | undefined, starts: number[], end: number, bucketOf: (ms: number) => number): Uptime[] | undefined {
  if (!range) return undefined
  const now = Date.now()
  const index = new Map(starts.map((start, i) => [start, i]))
  const up = starts.map(() => ({ running: 0, paused: 0 }))
  for (const [minute, running, paused] of range.rows) {
    const i = index.get(bucketOf(minute * MINUTE))
    if (i === undefined) continue
    up[i].running += running
    up[i].paused += paused
  }
  return starts.map((start, i) => {
    const seconds = Math.max(0, (Math.min(starts[i + 1] ?? end, now) - start) / 1000)
    const running = Math.min(up[i].running, seconds)
    const paused = Math.min(up[i].paused, seconds - running)
    return { running, paused, off: seconds - running - paused }
  })
}
