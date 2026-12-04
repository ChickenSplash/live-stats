import { useEffect, useId, useRef, useState } from 'react'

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
  /** Seconds of the bucket the server was running, paused and off, for the strip under the bar. */
  uptime?: Uptime
}
export type Uptime = { running: number; paused: number; off: number }

/** The server's states, in the order the strip and the key show them. */
const STATES = [
  { id: 'running', name: 'Running', className: 'fill-grass-dim', swatch: 'bg-grass-dim' },
  { id: 'paused', name: 'Paused, nobody on', className: 'fill-gold/70', swatch: 'bg-gold/70' },
  { id: 'off', name: 'Off', className: 'fill-edge-hi', swatch: 'bg-edge-hi' },
] as const
/** The strip's place under the floor, and its height. */
const STRIP = { gap: 3, height: 6 }

const HEIGHT = 280
const MARGIN = { top: 12, right: 8, bottom: 34, left: 60 }
/** Bars are cut into blocks this tall, like the leaderboards' bars on their side. */
const BLOCK = 12
const CUT = 2

/**
 * Stacked bars over time: one bar per bucket, one segment per series, each bar standing in a
 * dark slot and cut into blocks. Hover or tap a bar for its numbers.
 */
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
  const bar = Math.max(1, band - (band > 8 ? 4 : 1))
  const pattern = useId()
  const hatch = useId()
  const floor = MARGIN.top + plot.height
  const y = (n: number) => MARGIN.top + plot.height * (1 - n / top)
  const centre = (i: number) => MARGIN.left + band * (i + 0.5)
  // As many axis labels as fit without touching.
  const every = Math.max(1, Math.ceil(bars.length / Math.max(1, Math.floor(plot.width / 64))))
  const at = (x: number) => Math.min(bars.length - 1, Math.max(0, Math.floor((x - MARGIN.left) / band)))
  const point = (event: React.PointerEvent<SVGSVGElement>) => setHover(at(event.clientX - event.currentTarget.getBoundingClientRect().left))
  const shown = hover !== null && bars[hover] ? bars[hover] : null
  const hasUptime = bars.some((b) => b.uptime)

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
          <defs>
            {/* The cuts between blocks, counted up from the floor so every bar's line up. */}
            <pattern id={pattern} width={BLOCK} height={BLOCK} patternUnits="userSpaceOnUse" y={floor % BLOCK}>
              <rect width={BLOCK} height={CUT} className="fill-ground" />
            </pattern>
            {/* Across a slot the server was mostly off for. */}
            <pattern id={hatch} width={8} height={8} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width={2} height={8} className="fill-edge" />
            </pattern>
          </defs>
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(tick)} y2={y(tick)} className="stroke-edge" strokeWidth={1} />
              <text x={MARGIN.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-faint text-[11px]">
                {format(tick)}
              </text>
            </g>
          ))}
          {bars.map((data, i) => {
            let base = 0
            const left = centre(i) - bar / 2
            return (
              <g key={i}>
                <rect x={left} y={MARGIN.top} width={bar} height={plot.height} className={hover === i ? 'fill-raised' : 'fill-ground'} />
                {data.uptime && <Shade uptime={data.uptime} x={left} y={MARGIN.top} width={bar} height={plot.height} hatch={hatch} />}
                {data.values.map((value, s) => {
                  const from = y(base)
                  base += value
                  return value > 0 && <rect key={series[s].id} x={left} y={y(base)} width={bar} height={Math.max(1, from - y(base))} fill={series[s].colour} />
                })}
                {base > 0 && <rect x={left} y={y(base)} width={bar} height={floor - y(base)} fill={`url(#${pattern})`} />}
                {/* The whole band wide, so the strip runs on unbroken from bar to bar. */}
                {data.uptime && <Strip uptime={data.uptime} x={centre(i) - band / 2} y={floor + STRIP.gap} width={band} />}
                {i % every === 0 && (
                  <text x={centre(i)} y={HEIGHT - MARGIN.bottom + (hasUptime ? 20 : 16)} textAnchor="middle" className="fill-faint text-[11px]">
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
          {shown.uptime && <UptimeLine uptime={shown.uptime} />}
          {series.length > 1 && (
            <p className="mt-1 border-t border-edge pt-1">
              <span className="num">{format(shown.values.reduce((sum, n) => sum + n, 0))}</span>{' '}
              <span className="text-dim">in all</span>
            </p>
          )}
        </div>
      )}
      {hasUptime && <UptimeKey />}
    </div>
  )
}

const total = (u: Uptime) => u.running + u.paused + u.off

/** Tints a slot the server was mostly paused for gold, and hatches one it was mostly off for. */
function Shade({ uptime, x, y, width, height, hatch }: { uptime: Uptime; x: number; y: number; width: number; height: number; hatch: string }) {
  const all = total(uptime)
  if (all <= 0) return null
  if (uptime.off / all > 0.5) return <rect x={x} y={y} width={width} height={height} fill={`url(#${hatch})`} />
  if (uptime.paused / all > 0.5) return <rect x={x} y={y} width={width} height={height} className="fill-gold/[0.08]" />
  return null
}

/** A thin bar under the slot, split in proportion to how long the server was in each state. */
function Strip({ uptime, x, y, width }: { uptime: Uptime; x: number; y: number; width: number }) {
  const all = total(uptime)
  if (all <= 0) return null
  let at = x
  return STATES.map((state) => {
    const part = (uptime[state.id] / all) * width
    const left = at
    at += part
    return part > 0 && <rect key={state.id} x={left} y={y} width={part} height={STRIP.height} className={state.className} />
  })
}

const minutes = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 })
/** 45 min, 3 h 20 min, 2 d 4 h. */
function duration(seconds: number) {
  const m = Math.round(seconds / 60)
  if (m < 60) return `${minutes.format(m)} min`
  const h = Math.floor(m / 60)
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
  return h % 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${Math.floor(h / 24)} d`
}

function UptimeLine({ uptime }: { uptime: Uptime }) {
  const parts = STATES.filter((state) => Math.round(uptime[state.id] / 60) > 0)
  if (parts.length === 0) return null
  return (
    <p className="mt-1 flex flex-col gap-0.5 border-t border-edge pt-1 text-xs text-dim">
      {parts.map((state) => (
        <span key={state.id} className="flex items-center gap-2">
          <span className={`inline-block h-1.5 w-2.5 ${state.swatch}`} aria-hidden />
          {state.name} <span className="num ml-auto pl-3 text-ink">{duration(uptime[state.id])}</span>
        </span>
      ))}
    </p>
  )
}

function UptimeKey() {
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-faint" aria-label="The strip under the bars: the server's state">
      {STATES.map((state) => (
        <span key={state.id} className="flex items-center gap-1.5">
          <span className={`inline-block h-1.5 w-3 ${state.swatch}`} aria-hidden />
          {state.name}
        </span>
      ))}
    </p>
  )
}
