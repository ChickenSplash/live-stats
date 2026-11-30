/** An item or mob texture, or an empty slot when the game has none to show. */
export function Icon({ src, className = 'size-6' }: { src?: string; className?: string }) {
  return (
    <span className={`grid shrink-0 place-items-center border border-edge bg-ground/60 p-0.5 ${className}`} aria-hidden>
      {/* Animated textures are frame strips: show the top frame. */}
      {src && <img src={src} alt="" loading="lazy" className="pixelated size-full object-cover object-top" />}
    </span>
  )
}
