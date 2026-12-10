import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'

/**
 * The site's own scrollbar: a plain green block in a track that always takes its room, rather than
 * the browser's, which on some systems floats over the content and only widens on hover. CSS
 * can't turn that floating kind off, so the native bar is hidden (the no-scrollbar utility) and
 * this is drawn beside the content instead. Only with a mouse: touch screens keep their own.
 */
const FINE = '(pointer: fine)'
const MIN_THUMB = 24

type Metrics = { top: number; height: number } | null

function useFinePointer() {
  const [fine, setFine] = useState(() => matchMedia(FINE).matches)
  useEffect(() => {
    const query = matchMedia(FINE)
    const change = () => setFine(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return fine
}

/** The thumb's place for a scroller, or null when everything fits. */
function useMetrics(scroller: () => HTMLElement | null, track: RefObject<HTMLElement | null>, page: boolean, on: boolean) {
  const [metrics, setMetrics] = useState<Metrics>(null)
  useLayoutEffect(() => {
    const element = scroller()
    if (!on || !element) return setMetrics(null)
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const { scrollHeight, scrollTop, clientHeight } = element
        if (scrollHeight - clientHeight < 1) return setMetrics(null)
        const room = track.current?.clientHeight ?? clientHeight
        const height = Math.max(MIN_THUMB, (clientHeight / scrollHeight) * room)
        const top = (scrollTop / (scrollHeight - clientHeight)) * (room - height)
        setMetrics((now) => (now && now.top === top && now.height === height ? now : { top, height }))
      })
    }
    measure()
    const source: HTMLElement | Window = page ? window : element
    source.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    const resized = new ResizeObserver(measure)
    resized.observe(element)
    for (const child of element.children) resized.observe(child)
    // New lines (chat, a filtered list) change the height without resizing the scroller itself.
    const changed = new MutationObserver(() => {
      for (const child of element.children) resized.observe(child)
      measure()
    })
    changed.observe(element, { childList: true, subtree: true })
    return () => {
      cancelAnimationFrame(frame)
      source.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
      resized.disconnect()
      changed.disconnect()
    }
  }, [scroller, track, page, on])
  return metrics
}

/**
 * The track and thumb for `target`, or for the page itself. Put it beside the scroller in a flex
 * row (ScrollArea does that); the page's is fixed to the window's right edge.
 */
export function Scrollbar({ target, page = false }: { target?: RefObject<HTMLElement | null>; page?: boolean }) {
  const fine = useFinePointer()
  const track = useRef<HTMLDivElement>(null)
  const scroller = useRef(() => (page ? document.scrollingElement : target?.current) as HTMLElement | null).current
  const metrics = useMetrics(scroller, track, page, fine)

  // The page's track takes its room from the page, as a native one would.
  useLayoutEffect(() => {
    if (!page) return
    document.documentElement.classList.toggle('has-scrollbar', metrics !== null)
  }, [page, metrics])
  useEffect(() => () => document.documentElement.classList.remove('has-scrollbar'), [])

  // The wheel over a list's track scrolls the list, not the page behind it.
  useEffect(() => {
    const element = track.current
    if (page || !element) return
    const wheel = (event: WheelEvent) => {
      const box = scroller()
      if (!box) return
      event.preventDefault()
      box.scrollBy({ top: event.deltaY, left: 0 })
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [page, scroller, metrics !== null])

  if (!metrics) return null

  const drag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = scroller()
    const room = track.current?.clientHeight
    if (!box || !room || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const thumb = event.currentTarget
    thumb.setPointerCapture(event.pointerId)
    const startY = event.clientY
    const startTop = box.scrollTop
    const ratio = (box.scrollHeight - box.clientHeight) / Math.max(1, room - metrics.height)
    const move = (e: PointerEvent) => {
      box.scrollTop = startTop + (e.clientY - startY) * ratio
    }
    const up = () => {
      thumb.removeEventListener('pointermove', move)
      thumb.removeEventListener('pointerup', up)
      thumb.removeEventListener('pointercancel', up)
    }
    thumb.addEventListener('pointermove', move)
    thumb.addEventListener('pointerup', up)
    thumb.addEventListener('pointercancel', up)
  }

  // A press on the track pages towards it, as the browser's own does.
  const jump = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = scroller()
    if (!box || event.button !== 0) return
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top
    const direction = y < metrics.top ? -1 : 1
    box.scrollBy({ top: direction * box.clientHeight * 0.9, left: 0 })
  }

  return (
    <div
      ref={track}
      aria-hidden
      onPointerDown={jump}
      className={`scrollbar-track ${page ? 'fixed inset-y-0 right-0 z-30' : 'relative shrink-0 self-stretch'}`}
    >
      <div onPointerDown={drag} className="absolute inset-x-0 bg-grass" style={{ top: metrics.top, height: metrics.height }} />
    </div>
  )
}

type AreaProps<T extends 'div' | 'ul' | 'ol'> = {
  as?: T
  /** On the outer box: its size (max-h, flex-1) and place. */
  className?: string
  /** On the scroller itself: padding and its own layout. */
  innerClassName?: string
} & Omit<ComponentPropsWithRef<T>, 'className'>

/** A box that scrolls with the site's scrollbar beside its content. */
export function ScrollArea<T extends 'div' | 'ul' | 'ol' = 'div'>({ as, className = '', innerClassName = '', ref, ...rest }: AreaProps<T>) {
  const inner = useRef<HTMLElement | null>(null)
  const Tag = (as ?? 'div') as 'div'
  const setRef = (element: HTMLElement | null) => {
    inner.current = element
    if (typeof ref === 'function') ref(element as never)
    else if (ref) (ref as RefObject<HTMLElement | null>).current = element
  }
  return (
    <div className={`flex min-h-0 ${className}`}>
      <Tag ref={setRef} {...(rest as object)} className={`no-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto ${innerClassName}`} />
      <Scrollbar target={inner} />
    </div>
  )
}
