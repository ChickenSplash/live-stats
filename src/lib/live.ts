import { useQuery } from '@tanstack/react-query'

/** BlueMap's player list while the server is up, or nginx's stand-in while it's down. */
type StatusFile = { online: false } | { players: { uuid: string; name: string }[] }

export type Live = { online: boolean; players: { uuid: string; name: string }[] }

export function useLive() {
  return useQuery({
    queryKey: ['live'],
    queryFn: async (): Promise<Live> => {
      const response = await fetch('/status.json')
      if (!response.ok) throw new Error(`status.json: ${response.status}`)
      const status = (await response.json()) as StatusFile
      return 'players' in status ? { online: true, players: status.players } : { online: false, players: [] }
    },
    refetchInterval: 30_000,
  })
}
