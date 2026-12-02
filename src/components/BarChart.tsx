import { useEffect, useRef, useState } from 'react'

export type Series = { id: string; name: string; colour: string }
export type Bar = {
  /** Short, for the axis. */
  label: string
  /** In full, for the tooltip and the table. */
  title: string
  /** One per series, in order. */
  values: number[]
  /** Flagged below the axis: see the note under the chart. */
  marked?: boolean
}

const HEIGHT = 280
const MARGIN = { top: 12, right: 8, bottom: 34, left: 60 }
const MAX_BAR = 36
/** Surface showing between stacked segments. */
const GAP = 2

/** Stacked bars over time: one bar per bucket, one segment per series. Hover or tap a bar for its numbers. */
export function BarChart(props: { bars: Bar[]; series: Series[]; ticks: number[]; format: (n: number) => string }) {
  const { bars, series, ticks, format } = props
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])

  const plot = { width: Math.max(0, width - MARGIN.left - MARGIN.right), height: HEIGHT - MARGIN.top - MARGIN.bottom }
  const top = ticks.at(-1) || 1
  const band = plot.width / Math.max(1, bars.length)
  const bar = Math.max(1, Math.min(MAX_BAR, band - (band > 6 ? 3 : 1)))
  const y = (n: number) => MARGIN.top + plot.height * (1 - n / top)
  const centre = (i: number) => MARGIN.left + band * (i + 0.5)
  // As many axis labels as fit without touching.
  const every = Math.max(1, Math.ceil(bars.length / Math.max(1, Math.floor(plot.width / 64))))
  const at = (x: number) => Math.min(bars.length - 1, Math.max(0, Math.floor((x - MARGIN.left) / band)))
  const point = (event: React.PointerEvent<SVGSVGElement>) => setHover(at(event.clientX - event.currentTarget.getBoundingClientRect().left))
  const shown = hover !== null && bars[hover] ? bars[hover] : null

  return (
    <div ref={box} className="relative">
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label="Bar chart of the figures in the table below"
          className="block touch-pan-y"
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(tick)} y2={y(tick)} className="stroke-edge" strokeWidth={1} />
              <text x={MARGIN.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-faint text-[11px]">
                {format(tick)}
              </text>
            </g>
          ))}
          {hover !== null && (
            <rect x={MARGIN.left + band * hover} y={MARGIN.top} width={band} height={plot.height} className="fill-ink/5" />
          )}
          {bars.map((data, i) => {
            let base = 0
            return (
              <g key={i}>
                {data.values.map((value, s) => {
                  const from = y(base)
                  base += value
                  const height = from - y(base)
                  // Leave the gap out of slivers, or they'd vanish.
                  const gap = height > GAP + 1 ? GAP : 0
                  return (
                    value > 0 && (
                      <rect
                        key={series[s].id}
                        x={centre(i) - bar / 2}
                        y={from - height + gap}
                        width={bar}
                        height={Math.max(1, height - gap)}
                        rx={Math.min(2, bar / 2)}
                        fill={series[s].colour}
                      />
                    )
                  )
                })}
                {i % every === 0 && (
                  <text x={centre(i)} y={HEIGHT - MARGIN.bottom + 16} textAnchor="middle" className="fill-faint text-[11px]">
                    {data.label}
                  </text>
                )}
                {data.marked && (
                  <text x={centre(i)} y={HEIGHT - 3} textAnchor="middle" className="fill-dim text-[9px]">
                    ▲
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      )}
      {shown && (
        <div
          className="pointer-events-none absolute top-2 z-10 min-w-36 border-2 border-edge-hi bg-ground px-2.5 py-2 text-sm shadow-lg"
          // Beside the bar, on whichever side has room.
          style={centre(hover!) > width / 2 ? { right: width - centre(hover!) + band / 2 + 6 } : { left: centre(hover!) + band / 2 + 6 }}
        >
          <p className="mb-1 text-xs text-dim">{shown.title}</p>
          {series.map(
            (s, i) =>
              shown.values[i] > 0 && (
                <p key={s.id} className="flex items-center gap-2">
                  <svg width="10" height="10" aria-hidden>
                    <rect width="10" height="10" rx="2" fill={s.colour} />
                  </svg>
                  <span className="num">{format(shown.values[i])}</span>
                  <span className="text-dim">{s.name}</span>
                </p>
              ),
          )}
          {series.length > 1 && (
            <p className="mt-1 border-t border-edge pt-1">
              <span className="num">{format(shown.values.reduce((sum, n) => sum + n, 0))}</span>{' '}
              <span className="text-dim">in all</span>
            </p>
          )}
        </div>
      )}
    </div>
  )
}
