import { useState } from "react"
import { cn } from "cn"

import { compactNumber, niceMax } from "./chart-format"
import { useChartSize } from "./use-chart-size"

export type LineSeries = {
  id: string
  label: string
  /** One value per x label, oldest first. */
  values: readonly number[]
  /** `cyan` for the highlighted series; `neutral` for the one it is read against. */
  tone: "cyan" | "neutral"
}

const AXIS_WIDTH = 40
const AXIS_HEIGHT = 20
const TOP = 6
const END = 8

/**
 * Lines over time on a recessive axis (DESIGN.md Charts): four plain
 * gridlines with compact numbers, the period names under them, the
 * highlighted series in cyan with a dot on its latest point, and the other
 * in grey. It draws at the size its container gives it. Screen readers get
 * the values as a list (`describe` writes one line per point), so nothing
 * hides behind hover.
 */
export function LineChart({
  label,
  labels,
  series,
  describe,
  className,
}: {
  label: string
  labels: readonly string[]
  series: readonly LineSeries[]
  describe: (index: number) => string
  className?: string
}) {
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const size = useChartSize(box)
  const count = labels.length
  const top = niceMax(Math.max(0, ...series.flatMap((line) => line.values)))
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((share) => share * top)
  const every = count > 7 && (size?.width ?? 0) < 420 ? 2 : 1

  return (
    <div
      ref={setBox}
      data-slot="line-chart"
      className={cn("relative min-h-0 w-full", className)}
    >
      {size && count > 1 ? (
        <Plot
          width={size.width}
          height={size.height}
          labels={labels}
          series={series}
          ticks={ticks}
          top={top}
          every={every}
        />
      ) : null}
      <ul aria-label={label} className="sr-only">
        {labels.map((name, index) => (
          <li key={`${name}-${index}`}>{describe(index)}</li>
        ))}
      </ul>
    </div>
  )
}

function Plot({
  width,
  height,
  labels,
  series,
  ticks,
  top,
  every,
}: {
  width: number
  height: number
  labels: readonly string[]
  series: readonly LineSeries[]
  ticks: readonly number[]
  top: number
  every: number
}) {
  const plotWidth = Math.max(1, width - AXIS_WIDTH - END)
  const plotHeight = Math.max(1, height - AXIS_HEIGHT - TOP)
  const xAt = (index: number) =>
    AXIS_WIDTH + (index * plotWidth) / Math.max(1, labels.length - 1)
  const yAt = (value: number) => TOP + plotHeight - (value / top) * plotHeight
  return (
    <svg
      aria-hidden="true"
      width={width}
      height={height}
      className="absolute inset-0 overflow-visible text-xs"
      // Time runs left to right in every language, as on the printed reports.
      direction="ltr"
    >
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={AXIS_WIDTH}
            x2={width - END}
            y1={yAt(tick)}
            y2={yAt(tick)}
            className="stroke-border"
          />
          <text
            x={AXIS_WIDTH - 8}
            y={yAt(tick) + 4}
            textAnchor="end"
            className="fill-muted-foreground tabular-nums"
          >
            {tick ? compactNumber(tick) : "0"}
          </text>
        </g>
      ))}
      {labels.map((name, index) =>
        index % every === 0 || index === labels.length - 1 ? (
          <text
            key={`${name}-${index}`}
            x={xAt(index)}
            y={height - 4}
            textAnchor="middle"
            className="fill-muted-foreground"
          >
            {name}
          </text>
        ) : null
      )}
      {/* The grey line first, so the highlighted one draws over it. */}
      {[...series]
        .sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "neutral" ? -1 : 1))
        .map((line) => {
          const path = line.values
            .map(
              (value, index) =>
                `${index ? "L" : "M"}${xAt(index).toFixed(1)} ${yAt(value).toFixed(1)}`
            )
            .join(" ")
          const last = line.values.length - 1
          return (
            <g key={line.id}>
              <path
                d={path}
                fill="none"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                className={
                  line.tone === "cyan"
                    ? "stroke-chart-cyan"
                    : "stroke-chart-neutral"
                }
              />
              {line.tone === "cyan" && last >= 0 ? (
                <circle
                  cx={xAt(last)}
                  cy={yAt(line.values[last] ?? 0)}
                  r={4}
                  className="fill-chart-cyan"
                />
              ) : null}
            </g>
          )
        })}
    </svg>
  )
}
