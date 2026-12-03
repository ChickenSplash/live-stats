import { useState } from 'react'

/**
 * An item or mob icon, or an empty slot when the game has none to show. Flat 16 pixel textures
 * are scaled up with hard pixel edges; icons the game rendered (64 pixels, see icons/) are
 * scaled down smoothly, which keeps their edges from going ragged.
 */
export function Icon({ src, className = 'size-6' }: { src?: string; className?: string }) {
  const [smooth, setSmooth] = useState(false)
  return (
    <span className={`block shrink-0 overflow-hidden border border-edge bg-ground/60 p-0.5 ${className}`} aria-hidden>
      {/* Animated textures are frame strips: show the top frame. */}
      {src && (
        <img
          src={src}
          alt=""
          loading="lazy"
          onLoad={(event) => setSmooth(event.currentTarget.naturalWidth >= 64)}
          className={`${smooth ? '' : 'pixelated'} block size-full object-cover object-top`}
        />
      )}
    </span>
  )
}
