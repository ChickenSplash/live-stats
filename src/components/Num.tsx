import { useEffect, useRef } from 'react'

/**
 * A number that turns grass green and fades back whenever what it shows changes, which is how
 * live updates catch the eye. Give it a key when the same slot can come to show a different
 * statistic, so switching doesn't count as a change.
 */
export function Num({ children, className }: { children: string; className?: string }) {
  const element = useRef<HTMLSpanElement>(null)
  const shown = useRef(children)

  useEffect(() => {
    if (shown.current === children) return
    shown.current = children
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // An empty last keyframe fades to whatever colour the text normally has.
    element.current?.animate([{ color: 'var(--color-grass)' }, {}], { duration: 1500, easing: 'ease-out' })
  }, [children])

  return (
    <span ref={element} className={className}>
      {children}
    </span>
  )
}
