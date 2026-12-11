import type { ReactNode } from "react"
import { cn } from "cn"

import { AmountFigure } from "@/components/money-text"
import { Skeleton } from "@/components/ui/skeleton"

/** One figure over a register: a label, the amount and a short note. */
export type DatabaseFigure = {
  id: string
  label: string
  /** The figure itself, such as "QAR 24,600.00"; "—" when it is unknown. */
  value: ReactNode
  /** Red for money that is late (Overdue). */
  tone?: "default" | "destructive"
  /** One quiet line under the figure, such as "12 invoices". */
  note?: ReactNode
  /** Oldest first; drawn as a small line when it has two or more points. */
  series?: readonly number[]
}

/**
 * The figures strip over a register (`figures` on `DatabaseRegisterPage`;
 * owner decision, 12 Dec 2026, Invoices and Quotes): up to four server
 * figures side by side, each with an optional sparkline. Only the server's
 * numbers show; a page leaves the strip out when they are unavailable.
 * Phones scroll it sideways. `pending` draws the strip's skeleton.
 */
export function DatabaseFigures({
  label,
  figures,
  pending = false,
}: {
  /** What the figures are about, read aloud ("Invoice figures"). */
  label: string
  figures: readonly DatabaseFigure[]
  pending?: boolean
}) {
  return (
    <section
      aria-label={label}
      aria-busy={pending || undefined}
      data-slot="database-figures"
      className="-mx-4 flex snap-x [scrollbar-width:none] overflow-x-auto border-b sm:-mx-6 xl:-mx-10"
    >
      {figures.map((figure) => (
        <div
          key={figure.id}
          data-slot="database-figure"
          className="relative flex min-w-56 flex-1 snap-start flex-col gap-1 border-e px-4 py-3 last:border-e-0 sm:px-6"
        >
          <p className="text-xs text-muted-foreground">{figure.label}</p>
          {pending ? (
            <>
              <Skeleton className="h-7 w-36" />
              <Skeleton className="h-4 w-20" />
            </>
          ) : (
            <>
              <p>
                <AmountFigure
                  className={cn(
                    figure.tone === "destructive" &&
                      "text-destructive-foreground"
                  )}
                >
                  {figure.value}
                </AmountFigure>
              </p>
              {figure.note ? (
                <p className="text-xs text-muted-foreground">{figure.note}</p>
              ) : null}
              {figure.series && figure.series.length > 1 ? (
                <Sparkline
                  points={figure.series}
                  className={cn(
                    "absolute end-4 top-3 sm:end-6",
                    figure.tone === "destructive"
                      ? "text-destructive-foreground"
                      : "text-muted-foreground"
                  )}
                />
              ) : null}
            </>
          )}
        </div>
      ))}
    </section>
  )
}

const SPARK_WIDTH = 72
const SPARK_HEIGHT = 24

/** A small trend line, decorative: the figure beside it is what counts. */
export function Sparkline({
  points,
  className,
}: {
  points: readonly number[]
  className?: string
}) {
  const low = Math.min(...points)
  const high = Math.max(...points)
  const span = high - low || 1
  const step = SPARK_WIDTH / (points.length - 1)
  const path = points
    .map((point, index) => {
      const x = index * step
      const y = SPARK_HEIGHT - 2 - ((point - low) / span) * (SPARK_HEIGHT - 4)
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(" ")
  return (
    <svg
      aria-hidden="true"
      data-slot="sparkline"
      width={SPARK_WIDTH}
      height={SPARK_HEIGHT}
      viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
      // A trend reads left to right in either direction of text.
      className={cn("rtl:-scale-x-100", className)}
    >
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
