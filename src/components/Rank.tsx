const PODIUM = ['text-gold border-gold/60', 'text-iron border-iron/50', 'text-copper border-copper/60']

/** A 1-based position, in gold, iron or copper for the podium. */
export function Rank({ place, className = '' }: { place: number; className?: string }) {
  const colour = PODIUM[place - 1] ?? 'text-faint border-edge'
  return (
    <span className={`num grid h-7 min-w-7 shrink-0 place-items-center border-2 bg-ground px-1 text-sm ${colour} ${className}`}>
      {place}
    </span>
  )
}
