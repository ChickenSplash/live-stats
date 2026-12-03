import { useLive } from '../lib/live'

/** Server up or down, and who's on: everyone, spectators included. */
export function LiveBadge() {
  const data = useLive()
  if (!data) return null
  const playing = data.players.filter((p) => p.online)
  const names = playing.map((p) => p.name).join(', ')
  return (
    <span
      className="flex items-center gap-2 border-2 border-edge bg-panel px-3 py-1.5 text-sm whitespace-nowrap"
      title={data.online ? names || 'Nobody playing right now' : 'The server is offline'}
    >
      <span className={`size-2.5 ${data.online ? 'live-dot bg-grass' : 'bg-redstone'}`} aria-hidden />
      <span className="pixel">{data.online ? 'Online' : 'Offline'}</span>
      {data.online && (
        <span className="num text-dim">
          {playing.length}
          <span className="max-sm:sr-only"> playing</span>
        </span>
      )}
    </span>
  )
}

/** A small square on a player who's online now. */
export function OnlineDot({ uuid }: { uuid: string }) {
  const data = useLive()
  if (!data?.players.some((p) => p.uuid === uuid && p.online)) return null
  return <span className="live-dot size-2 shrink-0 bg-grass" title="Online now" />
}
