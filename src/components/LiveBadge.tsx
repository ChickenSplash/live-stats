import { useLive } from '../lib/live'

/** Server up or down, and who's on. Players hidden from BlueMap (spectators, vanished) don't count. */
export function LiveBadge() {
  const { data } = useLive()
  if (!data) return null
  const names = data.players.map((p) => p.name).join(', ')
  return (
    <span
      className="flex items-center gap-2 border-2 border-edge bg-ground px-2.5 py-1.5 text-sm"
      title={data.online ? names || 'Nobody playing right now' : 'The server is offline'}
    >
      <span className={`size-2.5 ${data.online ? 'live-dot bg-grass' : 'bg-redstone'}`} aria-hidden />
      <span className="pixel text-xs">{data.online ? 'Online' : 'Offline'}</span>
      {data.online && <span className="num text-dim">{data.players.length} playing</span>}
    </span>
  )
}

/** A small square on a player who's online now. */
export function OnlineDot({ uuid }: { uuid: string }) {
  const { data } = useLive()
  if (!data?.players.some((p) => p.uuid === uuid)) return null
  return <span className="live-dot size-2 shrink-0 bg-grass" title="Online now" />
}
