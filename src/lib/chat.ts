import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ChatLine } from './live'

/**
 * Who this browser is signed in to the chat as, if anyone; open is whether the site can write to
 * the server now; admin whether they're an operator, who may change the site's settings.
 */
export type Me = { player: { uuid: string; name: string } | null; open: boolean; admin?: boolean }

/** The site's answer, or its error in words. */
async function call<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/api/chat${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body && JSON.stringify(body),
  })
  const answer = await response.json().catch(() => ({}))
  if (!response.ok)
    throw new Error(answer.error ?? (response.status === 429 ? 'Slow down a little.' : "Couldn't reach the chat. Try again."))
  return answer as T
}

export const olderChat = (before: number, limit: number) =>
  call<{ messages: ChatLine[] }>(`?${new URLSearchParams({ before: String(before), limit: String(limit) })}`)

export function useMe() {
  return useQuery({ queryKey: ['chat-me'], queryFn: () => call<Me>('/me'), staleTime: 30_000 })
}

/** Signing in with /web's code, writing, and signing out: each leaves useMe up to date. */
export function useChatActions() {
  const client = useQueryClient()
  const setMe = (player: Me['player']) =>
    client.setQueryData<Me>(['chat-me'], (me) => ({ open: me?.open ?? true, admin: player ? me?.admin : false, player }))
  const refresh = () => client.invalidateQueries({ queryKey: ['chat-me'] })
  return {
    link: useMutation({
      mutationFn: (code: string) => call<Pick<Me, 'player'>>('/link', { code }),
      onSuccess: ({ player }) => {
        setMe(player)
        refresh()
      },
    }),
    send: useMutation({
      mutationFn: (text: string) => call<object>('/send', { text }),
      // Signed out meanwhile (elsewhere, or no longer allowed on the server), or the server went.
      onError: refresh,
    }),
    signOut: useMutation({
      mutationFn: () => call<object>('/signout', {}),
      onSuccess: () => setMe(null),
    }),
  }
}
