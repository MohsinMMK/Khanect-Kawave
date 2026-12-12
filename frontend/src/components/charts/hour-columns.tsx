import type { CSSProperties } from "react"
import { cn } from "cn"

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export type HourColumn = {
  /** The shop-time hour, 0–23. */
  hour: number
  /** The column's height against the tallest column; zero or more. */
  value: number
  /** What hover, focus and screen readers say about the hour. */
  description: string
}

/**
 * Columns by hour of the day, from the first hour with a figure to the last
 * (hours between without one show as gaps). One hue, columns at most 24px
 * with a rounded top, 2px apart on one baseline; each column is its own
 * hover and focus target with a tooltip, and the list reads out every hour.
 * Hour names sit under every column when they fit, else every third.
 */
export function HourColumns({
  label,
  columns,
  highlightPeak = false,
  className,
}: {
  label: string
  columns: readonly HourColumn[]
  /**
   * The Dashboard's form: the busiest hour in cyan, the others grey, so the
   * one hour that matters stands out (DESIGN.md Charts).
   */
  highlightPeak?: boolean
  /**
   * The plot's height; 160px by default. A card that stretches the plot
   * gives it a fixed height until it has room (`h-40 @3xl/dashboard:h-auto
   * @3xl/dashboard:flex-1`).
   */
  className?: string
}) {
  if (!columns.length) return null
  const byHour = new Map(columns.map((column) => [column.hour, column]))
  const first = Math.min(...columns.map((column) => column.hour))
  const last = Math.max(...columns.map((column) => column.hour))
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i)
  const tallest = Math.max(0, ...columns.map((column) => column.value))
  const every = hours.length > 8 ? 3 : 1

  return (
    <div
      data-slot="hour-columns"
      className="flex min-h-0 flex-1 flex-col gap-2"
    >
      <ul
        aria-label={label}
        className={cn(
          "flex items-end gap-0.5 border-b border-border",
          className ?? "h-40"
        )}
      >
        {hours.map((hour) => {
          const column = byHour.get(hour)
          const share =
            column && tallest > 0 ? Math.max(0, column.value) / tallest : 0
          const fill = !highlightPeak
            ? "bg-primary"
            : share === 1
              ? "bg-chart-cyan"
              : "bg-chart-neutral-quiet"
          return (
            <li
              key={hour}
              className="flex h-full min-w-0 flex-1 justify-center"
            >
              {column ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <div
                        tabIndex={0}
                        role="img"
                        aria-label={column.description}
                        className="group flex h-full w-full max-w-6 items-end rounded-t-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    }
                  >
                    <div
                      className={`h-(--share) min-h-0.5 w-full rounded-t-sm ${fill} transition-opacity group-hover:opacity-80 motion-reduce:transition-none`}
                      style={{ "--share": `${share * 100}%` } as CSSProperties}
                    />
                  </TooltipTrigger>
                  <TooltipContent>{column.description}</TooltipContent>
                </Tooltip>
              ) : null}
            </li>
          )
        })}
      </ul>
      <div
        aria-hidden="true"
        className="flex gap-0.5 text-xs text-muted-foreground tabular-nums"
      >
        {hours.map((hour, index) => (
          <span key={hour} className="min-w-0 flex-1 text-center">
            {index % every === 0 ? String(hour).padStart(2, "0") : ""}
          </span>
        ))}
      </div>
    </div>
  )
}
