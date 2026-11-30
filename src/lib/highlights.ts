import { total, value, type Player } from './data'
import { formatCompact, formatCount, formatDistance, formatTicks } from './format'

export type Highlight = {
  label: string
  score: (player: Player) => number
  format: (n: number) => string
  /** The leaderboard behind it. */
  to: string
}

const custom = (id: string) => (player: Player) => value(player, 'minecraft:custom', id)

const distance = (player: Player) =>
  Object.entries(player.stats['minecraft:custom'] ?? {})
    .filter(([id]) => id.endsWith('_one_cm'))
    .reduce((sum, [, n]) => sum + n, 0)

export const playTime: Highlight = {
  label: 'Play time',
  score: custom('minecraft:play_time'),
  format: formatTicks,
  to: '/leaderboards/general?stat=minecraft:play_time',
}

/** The headline numbers, for the server totals and each player's page. */
export const headlines: Highlight[] = [
  playTime,
  { label: 'Blocks mined', score: (p) => total(p, 'minecraft:mined'), format: formatCompact, to: '/leaderboards/mined' },
  { label: 'Mobs killed', score: custom('minecraft:mob_kills'), format: formatCount, to: '/leaderboards/general?stat=minecraft:mob_kills' },
  { label: 'Deaths', score: custom('minecraft:deaths'), format: formatCount, to: '/leaderboards/general?stat=minecraft:deaths' },
  { label: 'Distance travelled', score: distance, format: formatDistance, to: '/leaderboards/general?stat=minecraft:walk_one_cm' },
  { label: 'Items crafted', score: (p) => total(p, 'minecraft:crafted'), format: formatCompact, to: '/leaderboards/crafted' },
]

/** Fun podiums for the overview, on top of the headlines. */
export const records: Highlight[] = [
  ...headlines,
  {
    label: 'Diamonds mined',
    score: (p) => value(p, 'minecraft:mined', 'minecraft:diamond_ore') + value(p, 'minecraft:mined', 'minecraft:deepslate_diamond_ore'),
    format: formatCount,
    to: '/leaderboards/mined?stat=minecraft:deepslate_diamond_ore',
  },
  { label: 'Endermen killed', score: (p) => value(p, 'minecraft:killed', 'minecraft:enderman'), format: formatCount, to: '/leaderboards/killed?stat=minecraft:enderman' },
  { label: 'Jumps', score: custom('minecraft:jump'), format: formatCount, to: '/leaderboards/general?stat=minecraft:jump' },
]
