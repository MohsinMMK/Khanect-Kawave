import type { CSSProperties } from "react"
import { cn } from "cn"

export type RankedBar = {
  id: string
  label: string
  /** The bar's length against the longest bar; zero or more. */
  value: number
  /** The figure printed at the row's end, already formatted. */
  valueLabel: string
}

/**
 * Ranked horizontal bars (a meter list): one row per part, largest first as
 * the caller passes them, each with its name, its figure and a thin bar in
 * one hue on a shared start. The figures are printed, so nothing hides
 * behind hover. Bars are 8px with a rounded data end (DESIGN.md Charts).
 */
export function RankedBars({
  label,
  bars,
  className,
}: {
  label: string
  bars: readonly RankedBar[]
  className?: string
}) {
  const longest = Math.max(0, ...bars.map((bar) => bar.value))
  return (
    <ol
      aria-label={label}
      data-slot="ranked-bars"
      className={cn("flex flex-col gap-3", className)}
    >
      {bars.map((bar) => {
        const share = longest > 0 ? Math.max(0, bar.value) / longest : 0
        return (
          <li key={bar.id} className="flex min-w-0 flex-col gap-1 text-sm">
            <div className="flex min-w-0 items-baseline justify-between gap-3">
              <bdi className="min-w-0 truncate">{bar.label}</bdi>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {bar.valueLabel}
              </span>
            </div>
            <div aria-hidden="true" className="h-2 w-full">
              {share > 0 ? (
                <div
                  className="h-full w-(--share) min-w-0.5 rounded-e-sm bg-primary"
                  style={{ "--share": `${share * 100}%` } as CSSProperties}
                />
              ) : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
