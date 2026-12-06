const count = new Intl.NumberFormat('en-GB')
const compact = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 })
const relative = new Intl.RelativeTimeFormat('en-GB', { numeric: 'auto' })

// Statistics the game counts in ticks (20 a second); every *_one_cm one is in centimetres.
const TICKS = new Set([
  'minecraft:play_time',
  'minecraft:total_world_time',
  'minecraft:time_since_death',
  'minecraft:time_since_rest',
  'minecraft:sneak_time',
  // A named mob's time in a ticking chunk (live-stats).
  'live-stats:time_active',
])

export function formatCount(n: number) {
  return count.format(n)
}

export function formatCompact(n: number) {
  return n < 10_000 ? count.format(n) : compact.format(n)
}

export function formatDistance(cm: number) {
  const m = cm / 100
  if (m < 1000) return `${count.format(Math.round(m))} m`
  return `${count.format(Math.round(m / 100) / 10)} km`
}

export function formatTicks(ticks: number) {
  const minutes = Math.floor(ticks / 20 / 60)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m`
  if (minutes > 0) return `${mins}m`
  return `${Math.floor(ticks / 20)}s`
}

const UNITS = ['time', 'distance', 'damage', 'count'] as const

export function unit(id: string): (typeof UNITS)[number] {
  if (TICKS.has(id)) return 'time'
  if (id.endsWith('_one_cm')) return 'distance'
  if (id.startsWith('minecraft:damage_')) return 'damage'
  return 'count'
}

/** Biggest first, but keeping General's times, distances and damage apart from plain counts. */
export function byUnitThenValue(a: { id: string; n: number }, b: { id: string; n: number }) {
  return UNITS.indexOf(unit(a.id)) - UNITS.indexOf(unit(b.id)) || b.n - a.n
}

/** A General statistic in its own unit; everything else is a plain count. */
export function formatStat(id: string, n: number) {
  switch (unit(id)) {
    case 'time':
      return formatTicks(n)
    case 'distance':
      return formatDistance(n)
    case 'damage':
      // Counted in tenths of a point of health, and a heart is two points.
      return `${count.format(Math.round(n / 20))} ♥`
    default:
      return count.format(n)
  }
}

export function formatAgo(date: Date, now = Date.now()) {
  const seconds = Math.round((date.getTime() - now) / 1000)
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ]
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit)
  }
  return 'just now'
}
