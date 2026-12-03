/**
 * Flashes something that has just turned up: its border and every bit of its text start grass
 * green and fade back to their own colours, as a changed number does (Num).
 *
 * Script animations, not a CSS class: React moves list items by taking them out of the page and
 * putting them back, which restarts a CSS animation, so a row shuffled down by another one
 * jumping to the top would flash again. An animation started here carries on where it was.
 *
 * Each part fades to its own colour, read before anything starts, rather than to an empty
 * keyframe: Firefox takes an empty keyframe's colour from the parent, which is green itself
 * while it flashes, so text that inherits its colour stayed green and then snapped back.
 */
export function arrive(element: HTMLElement | null) {
  if (!element || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const timing = { duration: 1500, easing: 'ease-out' }
  const grass = 'var(--color-grass)'
  const parts = [...element.querySelectorAll('*')].map((part) => [part, getComputedStyle(part).color] as const)
  const own = getComputedStyle(element)
  element.animate([{ borderColor: grass, color: grass }, { borderColor: own.borderTopColor, color: own.color }], timing)
  for (const [part, color] of parts) part.animate([{ color: grass }, { color }], timing)
}
