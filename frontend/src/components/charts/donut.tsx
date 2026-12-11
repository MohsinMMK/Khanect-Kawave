import type { ReactNode } from "react"

import { DONUT_STROKE, type DonutTone } from "./chart-tones"

export type { DonutTone } from "./chart-tones"

export type DonutPart = {
  id: string
  value: number
  /** One of the named chart colours, in the legend's order. */
  tone: DonutTone
}

const SIZE = 150
const RING = 16
const GAP = 0.04

/**
 * A ring of parts with a figure in its middle (DESIGN.md Charts): at most
 * four parts in the cyan family and greys, a small gap between them, and a
 * legend beside it that prints every value, so the ring itself is hidden
 * from screen readers.
 */
export function Donut({
  parts,
  children,
}: {
  parts: readonly DonutPart[]
  /** The figure and its caption, centred in the ring. */
  children?: ReactNode
}) {
  const total = parts.reduce((sum, part) => sum + Math.max(0, part.value), 0)
  const radius = SIZE / 2 - RING / 2 - 2
  const centre = SIZE / 2
  const shown = parts.filter((part) => part.value > 0)
  let angle = -Math.PI / 2
  const arcs = shown.map((part) => {
    const sweep = (part.value / total) * Math.PI * 2
    const gap = shown.length > 1 ? GAP : 0
    const start = angle
    const end = angle + Math.max(0.001, sweep - gap)
    angle += sweep
    // One whole part is a full circle: an arc cannot start and end together.
    if (shown.length === 1)
      return { id: part.id, tone: part.tone, circle: true, d: "" }
    const x1 = centre + radius * Math.cos(start)
    const y1 = centre + radius * Math.sin(start)
    const x2 = centre + radius * Math.cos(end)
    const y2 = centre + radius * Math.sin(end)
    const large = end - start > Math.PI ? 1 : 0
    return {
      id: part.id,
      tone: part.tone,
      circle: false,
      d: `M${x1.toFixed(2)} ${y1.toFixed(2)} A${radius} ${radius} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    }
  })
  return (
    <div data-slot="donut" className="relative size-36 shrink-0">
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="size-full"
      >
        {total > 0 ? (
          arcs.map((arc) =>
            arc.circle ? (
              <circle
                key={arc.id}
                cx={centre}
                cy={centre}
                r={radius}
                fill="none"
                strokeWidth={RING}
                className={DONUT_STROKE[arc.tone]}
              />
            ) : (
              <path
                key={arc.id}
                d={arc.d}
                fill="none"
                strokeWidth={RING}
                className={DONUT_STROKE[arc.tone]}
              />
            )
          )
        ) : (
          <circle
            cx={centre}
            cy={centre}
            r={radius}
            fill="none"
            strokeWidth={RING}
            className="stroke-muted"
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {children}
      </div>
    </div>
  )
}
