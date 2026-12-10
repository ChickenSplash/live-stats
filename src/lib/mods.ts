import { useQuery } from '@tanstack/react-query'

/**
 * A mod the server runs, as the live-stats mod lists them at start (GET /api/mods): the jars in
 * its mods folder, not the libraries inside them. icon says whether /data/mods/<id>.png is there.
 */
export type ServerMod = {
  id: string
  name: string
  version: string
  description: string
  authors: string[]
  url?: string
  /** What the mod's own files say: client, server or universal (most mods, whether players need them or not). */
  environment: string
  icon?: boolean
}

export function useMods() {
  return useQuery({
    queryKey: ['mods'],
    queryFn: async () => {
      const response = await fetch('/api/mods')
      if (!response.ok) throw new Error(`mods: ${response.status}`)
      return ((await response.json()) as { mods: ServerMod[] }).mods
    },
    staleTime: 10 * 60_000,
  })
}

export const modIcon = (mod: ServerMod) => (mod.icon ? `/data/mods/${encodeURIComponent(mod.id)}.png` : undefined)
