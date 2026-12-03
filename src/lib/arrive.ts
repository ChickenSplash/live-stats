/**
 * Flashes something that has just turned up: its border and every bit of its text start grass
 * green and fade back to their own colours, as a changed number does (Num).
 *
 * Script animations, not a CSS class: React moves list items by taking them out of the page and
 * putting them back, which restarts a CSS animation, so a row shuffled down by another one
 * jumping to the top would flash again. An animation started here carries on where it was.
 */
export function arrive(element: HTMLElement | null) {
  if (!element || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const timing = { duration: 1500, easing: 'ease-out' }
  // An empty last keyframe fades to whatever colour each part normally has.
  element.animate([{ borderColor: 'var(--color-grass)', color: 'var(--color-grass)' }, {}], timing)
  for (const part of element.querySelectorAll('*')) part.animate([{ color: 'var(--color-grass)' }, {}], timing)
}
