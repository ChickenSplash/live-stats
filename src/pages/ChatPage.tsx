import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react'
import { Link } from 'react-router'
import { Head } from '../components/Head'
import { Runs } from '../components/Runs'
import { Notice, PageTitle } from '../components/Section'
import { arrive } from '../lib/arrive'
import { olderChat, useChatActions, useMe } from '../lib/chat'
import { useLive, type ChatLine } from '../lib/live'

const PAGE = 100
const MAX_LENGTH = 256
/** This close to the bottom counts as at the bottom, so new lines keep it there. */
const NEAR_BOTTOM = 48
/** Scrolled up to within this of the top, the next older lines load. */
const NEAR_TOP = 400

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const full = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short' })
const date = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

/** /web's codes already traded in, so a second run of the effect doesn't spend one twice. */
const redeemed = new Set<string>()

/**
 * The in-game chat, live: what players say there and on this site, and the server's own lines
 * (deaths, joins, advancements). Anyone can read it; players who sign in with /web can write.
 */
export function ChatPage() {
  const live = useLive()
  const { data: me } = useMe()
  const { link } = useChatActions()
  const redeem = link.mutate

  // Arrived from /web's link: trade its code for a sign-in, and take it out of the address.
  useEffect(() => {
    const code = /^#link=([A-Za-z0-9_-]+)$/.exec(location.hash)?.[1]
    if (!code || redeemed.has(code)) return
    redeemed.add(code)
    history.replaceState(null, '', location.pathname + location.search)
    redeem(code)
  }, [redeem])

  if (!live) return <Notice title="Loading the chat…" />
  const signedIn = me?.player
  return (
    // Fills the page down to the footer, the lines scrolling inside it.
    <div className="flex flex-1 flex-col gap-3">
      <PageTitle
        title="Chat"
        aside={<span className="text-sm text-dim max-sm:hidden">{signedIn ? `Signed in as ${signedIn.name}` : 'Live from the server'}</span>}
      />
      {link.isError && (
        <p role="alert" className="border-2 border-redstone/60 bg-panel px-4 py-3 text-sm">
          {link.error.message}
        </p>
      )}
      {link.isSuccess && (
        <p role="status" className="border-2 border-grass-dim bg-panel px-4 py-3 text-sm">
          You're signed in as <span className="pixel">{link.data.player?.name}</span>: what you write here shows in game.
        </p>
      )}
      <div className="panel flex min-h-96 flex-1 flex-col">
        <Log lines={live.chat} />
        <Composer online={live.online} />
      </div>
    </div>
  )
}

/** The lines, oldest at the top, kept scrolled to the newest unless the reader has scrolled up. */
function Log({ lines: latest }: { lines: ChatLine[] }) {
  const box = useRef<HTMLOListElement>(null)
  const atBottom = useRef(true)
  /** The scroll height before older lines went in above, to keep what's in view in place. */
  const heightBefore = useRef<number | null>(null)
  const highest = useRef<number | null>(null)
  const [older, setOlder] = useState<ChatLine[]>([])
  const [more, setMore] = useState(true)
  const [loading, setLoading] = useState(false)
  const busy = useRef(false)
  const [failed, setFailed] = useState(false)

  const lines = useMemo(() => {
    const byId = new Map<number, ChatLine>()
    for (const line of [...older, ...latest]) byId.set(line.id, line)
    return [...byId.values()].sort((a, b) => a.id - b.id)
  }, [older, latest])
  // The relay sends its latest hundred up front, so fewer means there's nothing before them.
  const hasOlder = more && lines.length >= PAGE

  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    if (heightBefore.current !== null) {
      element.scrollTop += element.scrollHeight - heightBefore.current
      heightBefore.current = null
    } else if (atBottom.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [lines])
  // After the lines' own effects, which compare against what was highest before this render.
  useEffect(() => {
    if (lines.length > 0) highest.current = Math.max(highest.current ?? 0, lines.at(-1)!.id)
  }, [lines])

  async function loadOlder() {
    if (busy.current) return
    busy.current = true
    setLoading(true)
    setFailed(false)
    try {
      const { messages } = await olderChat(lines[0].id, PAGE)
      heightBefore.current = box.current?.scrollHeight ?? null
      setOlder((now) => [...messages, ...now])
      if (messages.length < PAGE) setMore(false)
    } catch {
      setFailed(true)
    } finally {
      busy.current = false
      setLoading(false)
    }
  }

  return (
    <ol
      ref={box}
      aria-label="Chat"
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
        atBottom.current = scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM
        // Older lines load by themselves on the way up; only a failure waits for the button.
        if (scrollTop < NEAR_TOP && hasOlder && !failed) loadOlder()
      }}
      // As tall as the space left down to the footer, however many lines there are: contain-size
      // keeps the lines from making the page itself taller.
      className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-2 contain-size sm:p-3"
    >
      {hasOlder && (
        <li className="self-center pb-2">
          <button type="button" onClick={loadOlder} disabled={loading} className="tab disabled:opacity-50">
            {loading ? 'Loading…' : failed ? "Couldn't load them. Try again" : 'Load older'}
          </button>
        </li>
      )}
      {lines.length === 0 && <li className="m-auto text-sm text-faint">Nothing said yet.</li>}
      {lines.map((line, i) => (
        <Line key={line.id} line={line} before={lines[i - 1]} highest={highest} />
      ))}
    </ol>
  )
}

/** One line, with the day above it where the day changes. New ones flash green as they arrive, as the feed's do. */
function Line({ line, before, highest }: { line: ChatLine; before?: ChatLine; highest: RefObject<number | null> }) {
  const element = useRef<HTMLDivElement>(null)
  const day = new Date(line.at).toDateString()
  const newDay = !before || new Date(before.at).toDateString() !== day

  useEffect(() => {
    const seen = highest.current
    if (seen === null || line.id <= seen) return
    arrive(element.current)
  }, [line.id, highest])

  const at = new Date(line.at)
  return (
    <li>
      {newDay && (
        <p className="pixel flex items-center gap-3 py-2 text-xs text-faint before:h-0.5 before:flex-1 before:bg-edge after:h-0.5 after:flex-1 after:bg-edge">
          {dayName(at)}
        </p>
      )}
      <div ref={element} className="flex items-start gap-2.5 border-2 border-transparent px-1.5 py-1 hover:bg-raised">
        {line.kind === 'game' ? (
          <>
            <span className="size-5 shrink-0" aria-hidden />
            <p className="pixel min-w-0 flex-1 text-sm leading-6 break-words whitespace-pre-wrap text-dim">
              <Runs runs={line.runs} />
            </p>
          </>
        ) : (
          <>
            <Head player={line} className="mt-0.5 size-5" />
            <p className="min-w-0 flex-1 text-sm leading-6 break-words">
              <Link to={`/players/${line.name}`} className="pixel mr-2 hover:text-grass">
                {line.name}
              </Link>
              {line.kind === 'web' && (
                <span
                  title="Sent from this site"
                  className="pixel mr-2 border border-edge-hi px-1 align-[1px] text-[10px] text-faint uppercase"
                >
                  web
                </span>
              )}
              {line.text}
            </p>
          </>
        )}
        <time dateTime={at.toISOString()} title={full.format(at)} className="num shrink-0 pt-0.5 text-xs font-normal text-faint">
          {time.format(at)}
        </time>
      </div>
    </li>
  )
}

function dayName(at: Date) {
  const today = new Date()
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (at.toDateString() === today.toDateString()) return 'Today'
  if (at.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.format(at)
}

/** Where a signed-in player writes; for everyone else, how to sign in. */
function Composer({ online }: { online: boolean }) {
  const { data: me } = useMe()
  const { send, signOut } = useChatActions()
  const [text, setText] = useState('')
  const input = useRef<HTMLInputElement>(null)

  if (!me?.player) {
    return (
      <p className="border-t-2 border-edge px-4 py-3 text-sm text-dim">
        Anyone can read along. To write here, type <kbd className="pixel text-ink">/web</kbd> in game and open the link it gives you.
      </p>
    )
  }
  const player = me.player
  const open = online && me.open
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const message = text.trim()
    if (!message || send.isPending) return
    send.mutate(message, {
      onSuccess: () => {
        setText('')
        input.current?.focus()
      },
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 border-t-2 border-edge p-3">
      <div className="flex items-center gap-2">
        <Head player={player} className="size-8 max-sm:hidden" />
        <input
          ref={input}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            send.reset()
          }}
          maxLength={MAX_LENGTH}
          disabled={!open}
          aria-label="Message"
          placeholder={open ? `Message as ${player.name}` : 'The server is offline, so the chat is read-only for now'}
          className="h-10 min-w-0 flex-1 border-2 border-edge bg-ground px-3 text-sm transition-colors outline-none placeholder:text-faint hover:border-edge-hi focus:border-grass disabled:opacity-60"
        />
        <button type="submit" disabled={!open || !text.trim() || send.isPending} className="tab h-10 px-4 disabled:opacity-50">
          Send
        </button>
      </div>
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-faint">
        {send.isError ? (
          <span role="alert" className="text-redstone">
            {send.error.message}
          </span>
        ) : (
          <span>Shows in game as [web] &lt;{player.name}&gt;</span>
        )}
        <span aria-hidden>·</span>
        <button type="button" onClick={() => signOut.mutate()} className="underline-offset-2 hover:text-ink hover:underline">
          Sign out
        </button>
        {text.length > MAX_LENGTH - 40 && <span className="num ml-auto font-normal">{MAX_LENGTH - text.length} left</span>}
      </p>
    </form>
  )
}
