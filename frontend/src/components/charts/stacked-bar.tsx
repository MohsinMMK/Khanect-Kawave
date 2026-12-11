import type { CSSProperties } from "react"
import { cn } from "cn"

export type StackedPart = {
  id: string
  label: string
  /** The part's length against the whole; zero or more. */
  value: number
  /** The figure printed under the bar, already formatted. */
  valueLabel: string
  /** A chart colour, or `alert` for the late part that needs attention. */
  tone: "cyan" | "cyan-deep" | "neutral" | "neutral-quiet" | "alert"
}

const FILL: Record<StackedPart["tone"], string> = {
  cyan: "bg-chart-cyan",
  "cyan-deep": "bg-chart-cyan-deep",
  neutral: "bg-chart-neutral",
  "neutral-quiet": "bg-chart-neutral-quiet",
  alert: "bg-destructive",
}

/**
 * One bar split into parts with every part named and its figure printed
 * under it (DESIGN.md Charts), such as money owed by how late it is. The
 * colour never stands alone: each part has its label beside a dot. Parts
 * with nothing in them keep their label and figure but no bar.
 */
export function StackedBar({
  label,
  parts,
}: {
  label: string
  parts: readonly StackedPart[]
}) {
  const total = parts.reduce((sum, part) => sum + Math.max(0, part.value), 0)
  return (
    <div data-slot="stacked-bar" className="flex flex-col gap-3">
      <div aria-hidden="true" className="flex h-2.5 w-full gap-1">
        {total > 0 ? (
          parts.map((part) =>
            part.value > 0 ? (
              <div
                key={part.id}
                className={cn(
                  "h-full w-(--share) min-w-1 rounded-full",
                  FILL[part.tone]
                )}
                style={
                  {
                    "--share": `${(part.value / total) * 100}%`,
                  } as CSSProperties
                }
              />
            ) : null
          )
        ) : (
          <div className="h-full w-full rounded-full bg-muted" />
        )}
      </div>
      <ul
        aria-label={label}
        className="grid grid-cols-2 gap-3 @xl/card:grid-cols-5"
      >
        {parts.map((part) => (
          <li key={part.id} className="flex min-w-0 flex-col gap-0.5">
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span
                aria-hidden="true"
                className={cn("size-2 shrink-0 rounded-full", FILL[part.tone])}
              />
              <span className="truncate">{part.label}</span>
            </span>
            <span className="text-sm font-medium tabular-nums">
              {part.valueLabel}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
