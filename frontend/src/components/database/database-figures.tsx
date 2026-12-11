import type { ReactNode } from "react"
import { cn } from "cn"

import { Sparkline } from "@/components/charts/sparkline"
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
      // The strip scrolls sideways on narrow screens; keyboard users need to
      // reach it to scroll it (WCAG 2.1.1).
      tabIndex={0}
      className="-mx-4 flex snap-x [scrollbar-width:none] overflow-x-auto border-b outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:-mx-6 xl:-mx-10"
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
                  values={figure.series}
                  tone="current"
                  className={cn(
                    "absolute end-4 top-3 h-6 sm:end-6 rtl:-scale-x-100",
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
