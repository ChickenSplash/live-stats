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

/**
 * A data pack, as the live-stats mod lists them at start and after each /reload: every pack in
 * the world's datapacks folder, enabled or not, and the game's own optional packs that are on.
 * icon says whether /data/datapacks/<key>.png is there.
 */
export type Datapack = {
  id: string
  key: string
  name: string
  description: string
  enabled: boolean
  /** world: from the world's datapacks folder; game: one of the game's own optional packs. */
  source: 'world' | 'game'
  icon?: boolean
}

const fetchMods = async () => {
  const response = await fetch('/api/mods')
  if (!response.ok) throw new Error(`mods: ${response.status}`)
  const body = (await response.json()) as { minecraft?: string; mods: ServerMod[]; datapacks?: Datapack[] }
  return { minecraft: body.minecraft ?? '', mods: body.mods, datapacks: body.datapacks ?? [] }
}

export function useMods() {
  return useQuery({ queryKey: ['mods'], queryFn: fetchMods, staleTime: 10 * 60_000, select: (data) => data.mods })
}

/** The Minecraft version the server runs, empty when it hasn't said. */
export function useGameVersion() {
  return useQuery({ queryKey: ['mods'], queryFn: fetchMods, staleTime: 10 * 60_000, select: (data) => data.minecraft })
}

export function useDatapacks() {
  return useQuery({ queryKey: ['mods'], queryFn: fetchMods, staleTime: 10 * 60_000, select: (data) => data.datapacks })
}

// The version in the address, so a cache (Cloudflare, the browser) never shows an old icon after an update.
export const modIcon = (mod: ServerMod) =>
  mod.icon ? `/data/mods/${encodeURIComponent(mod.id)}.png?v=${encodeURIComponent(mod.version)}` : undefined

export const datapackIcon = (pack: Datapack) => (pack.icon ? `/data/datapacks/${encodeURIComponent(pack.key)}.png` : undefined)
