import { useEffect, useRef, useState } from 'react'
import type { Player } from '../lib/data'

/** The front of a player's head, face plus hat layer, cut from their skin. */
export function Head({ player, className = 'size-8' }: { player: Pick<Player, 'uuid' | 'name'>; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    const skin = new Image()
    skin.onload = () => {
      const context = canvas.current?.getContext('2d')
      if (!context) return
      context.clearRect(0, 0, 8, 8)
      context.drawImage(skin, 8, 8, 8, 8, 0, 0, 8, 8)
      context.drawImage(skin, 40, 8, 8, 8, 0, 0, 8, 8)
    }
    skin.onerror = () => setMissing(true)
    skin.src = `/data/skins/${player.uuid}.png`
  }, [player.uuid])

  if (missing) {
    return (
      <span className={`pixel grid shrink-0 place-items-center bg-edge text-dim ${className}`} aria-hidden>
        {player.name[0].toUpperCase()}
      </span>
    )
  }
  return <canvas ref={canvas} width={8} height={8} className={`pixelated shrink-0 bg-edge ${className}`} aria-hidden />
}
