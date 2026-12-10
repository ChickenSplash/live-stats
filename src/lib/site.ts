import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

/**
 * What the site calls itself, set in the server's config/live-stats/site.json or on the Settings
 * page by an operator. map says whether there's a BlueMap to show; mirror whether this is the
 * read-only copy served while the Minecraft server is off.
 */
export type SiteSettings = TextSettings & {
  /** Ids of the server's mods that players need in their own game too. */
  needed: string[]
  /** Mods recommended for players' own games. */
  clientMods: ClientMod[]
}
export type TextSettings = {
  name: string
  tagline: string
  kicker: string
  heading: string
  address: string
  description: string
  url: string
}
export type ClientMod = { name: string; url: string; note: string }
export type Site = SiteSettings & { map: boolean; mirror: boolean }

/** The fields an operator can change, in the order the Settings page shows them. */
export const FIELDS: { key: keyof TextSettings; label: string; hint: string; max: number }[] = [
  { key: 'name', label: 'Name', hint: 'Big, at the top of the sidebar', max: 24 },
  { key: 'tagline', label: 'Tagline', hint: 'Small, under the name', max: 40 },
  { key: 'kicker', label: 'Overview label', hint: 'Small, above the overview heading', max: 40 },
  { key: 'heading', label: 'Overview heading', hint: 'The overview page’s big title', max: 40 },
  { key: 'address', label: 'Server address', hint: 'What players join with; leave empty to hide it', max: 100 },
  { key: 'description', label: 'Description', hint: 'Shown where the site is linked to', max: 200 },
  { key: 'url', label: 'Website address', hint: 'Where /web’s links point, such as https://stats.example.org', max: 200 },
]

export function useSite() {
  return useQuery({
    queryKey: ['site'],
    queryFn: async () => {
      const response = await fetch('/api/site')
      if (!response.ok) throw new Error(`site: ${response.status}`)
      return (await response.json()) as Site
    },
    staleTime: 5 * 60_000,
  })
}

/** Saves the settings (operators only), and shows them everywhere at once. */
export function useSaveSettings() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (settings: SiteSettings) => {
      const response = await fetch('/api/chat/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      })
      const answer = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(answer.error ?? "Couldn't save. Try again.")
      return answer as SiteSettings
    },
    onSuccess: (saved) => client.setQueryData<Site>(['site'], (site) => site && { ...site, ...saved }),
  })
}
