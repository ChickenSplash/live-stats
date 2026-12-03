import type { TooltipRun } from '../lib/live'

/**
 * The game's styled text (tooltips, death messages and the like) in its own colours. Its white
 * is the page's ink and its greys the page's, so plain text sits with the rest of the site; the
 * coloured parts (enchantments, effects, a join's yellow) keep theirs. White is left to inherit,
 * so a dimmed parent dims it too.
 */
export function Runs({ runs }: { runs: TooltipRun[] }) {
  const colour = (c?: string) =>
    c === undefined || c === '#ffffff' ? undefined : c === '#aaaaaa' ? 'var(--color-dim)' : c === '#555555' ? 'var(--color-faint)' : c
  return runs.map((run, i) => (
    <span key={i} style={{ color: colour(run.colour) }} className={run.italic ? 'italic' : undefined}>
      {run.text}
    </span>
  ))
}
