import { Link } from 'react-router'
import { value, type Player } from '../lib/data'
import { formatAgo, formatCount } from '../lib/format'
import { playTime } from '../lib/highlights'
import { Head } from './Head'
import { OnlineDot } from './LiveBadge'
import { Num } from './Num'

/** A player at a glance: head, whether they're on, play time and deaths. Opens their page. */
export function PlayerCard({ player }: { player: Player }) {
  const deaths = value(player, 'minecraft:custom', 'minecraft:deaths')
  return (
    <Link to={`/players/${player.name}`} className="panel flex items-center gap-3 p-3 transition-colors hover:border-edge-hi">
      <Head player={player} className="size-12" />
      <span className="min-w-0 flex-1">
        <span className="pixel flex items-center gap-2 text-xl">
          <span className="truncate">{player.name}</span>
          <OnlineDot uuid={player.uuid} />
        </span>
        <span className="block text-xs text-faint">
          {player.online ? 'Online now' : `Seen ${formatAgo(new Date(player.seen))}`}
        </span>
      </span>
      <span className="text-right">
        <Num className="num block">{playTime.format(playTime.score(player))}</Num>
        <span className="block text-xs text-faint">
          <Num>{formatCount(deaths)}</Num> {deaths === 1 ? 'death' : 'deaths'}
        </span>
      </span>
    </Link>
  )
}

export function PlayerGrid({ players }: { players: Player[] }) {
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {players.map((player) => (
        <li key={player.uuid}>
          <PlayerCard player={player} />
        </li>
      ))}
    </ul>
  )
}
