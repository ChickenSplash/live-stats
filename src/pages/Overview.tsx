import { Link } from 'react-router'
import { LiveActivity } from '../components/Activity'
import { Head } from '../components/Head'
import { CopyAddress } from '../components/Layout'
import { OnlineDot } from '../components/LiveBadge'
import { Num } from '../components/Num'
import { Rank } from '../components/Rank'
import { Section } from '../components/Section'
import { ranking, value, type Stats } from '../lib/data'
import { formatAgo, formatCount } from '../lib/format'
import { headlines, playTime, records, type Highlight } from '../lib/highlights'

export function Overview({ stats }: { stats: Stats }) {
  const { players } = stats
  return (
    <>
      <section className="panel grid gap-6 p-5 sm:p-6 lg:grid-cols-[1fr_1.4fr]">
        <div className="flex flex-col justify-between gap-5">
          <div>
            <p className="text-xs tracking-wide text-grass uppercase">Survival server</p>
            <h1 className="pixel mt-1 text-4xl font-bold sm:text-5xl">EEG Season 8</h1>
            <p className="mt-3 max-w-sm text-dim">
              Every block mined, mob slain and death suffered, for all {players.length} players.
            </p>
          </div>
          <CopyAddress className="self-start" />
        </div>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {headlines.map((h) => (
            <Link key={h.label} to={h.to} className="flex flex-col gap-1 border-2 border-edge bg-raised p-3 transition-colors hover:border-edge-hi">
              <dt className="text-xs text-dim">{h.label}</dt>
              <dd className="num text-2xl">
                <Num>{h.format(players.reduce((sum, p) => sum + h.score(p), 0))}</Num>
              </dd>
            </Link>
          ))}
        </dl>
      </section>

      <Section title="Players">
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {players.map((player) => (
            <li key={player.uuid}>
              <Link
                to={`/players/${player.name}`}
                className="panel flex items-center gap-3 p-3 transition-colors hover:border-edge-hi"
              >
                <Head player={player} className="size-12" />
                <span className="min-w-0 flex-1">
                  <span className="pixel flex items-center gap-2 text-xl">
                    <span className="truncate">{player.name}</span>
                    <OnlineDot uuid={player.uuid} />
                  </span>
                  <span className="block text-xs text-faint">{player.online ? 'Online now' : `Seen ${formatAgo(new Date(player.seen))}`}</span>
                </span>
                <span className="text-right">
                  <Num className="num block">{playTime.format(playTime.score(player))}</Num>
                  <span className="block text-xs text-faint">
                    <Num>{formatCount(value(player, 'minecraft:custom', 'minecraft:deaths'))}</Num> deaths
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Records" aside={<Link to="/leaderboards" className="text-sm text-grass hover:underline">All leaderboards</Link>}>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {records.map((record) => (
            <li key={record.label}>
              <Podium stats={stats} highlight={record} />
            </li>
          ))}
        </ul>
      </Section>

      <LiveActivity stats={stats} />
    </>
  )
}

function Podium({ stats, highlight }: { stats: Stats; highlight: Highlight }) {
  const top = ranking(stats.players, highlight.score).slice(0, 3)
  return (
    <Link to={highlight.to} className="panel flex h-full flex-col gap-3 p-4 transition-colors hover:border-edge-hi">
      <h3 className="pixel text-dim">{highlight.label}</h3>
      {top.length === 0 ? (
        <p className="text-sm text-faint">Nobody yet</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {top.map((row, i) => (
            <li key={row.player.uuid} className="flex items-center gap-2.5">
              <Rank place={i + 1} />
              <Head player={row.player} className="size-6" />
              <span className="min-w-0 flex-1 truncate">{row.player.name}</span>
              <Num className="num">{highlight.format(row.value)}</Num>
            </li>
          ))}
        </ol>
      )}
    </Link>
  )
}
