import { useEffect, useState, type ReactNode } from "react"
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
  const [strip, setStrip] = useState<HTMLElement | null>(null)
  const [scrolls, setScrolls] = useState(false)
  // The strip only needs a tab stop while it overflows and scrolls sideways.
  useEffect(() => {
    if (!strip || typeof ResizeObserver === "undefined") return
    const measure = () => setScrolls(strip.scrollWidth > strip.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [strip, figures.length, pending])
  return (
    <section
      ref={setStrip}
      aria-label={label}
      aria-busy={pending || undefined}
      data-slot="database-figures"
      // While it scrolls sideways, keyboard users need to reach it to scroll
      // it (WCAG 2.1.1).
      tabIndex={scrolls ? 0 : undefined}
      className="-mx-4 flex snap-x [scrollbar-width:none] overflow-x-auto border-b outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:-mx-6 xl:-mx-10"
    >
      {figures.map((figure) => (
        <div
          key={figure.id}
          data-slot="database-figure"
          // Never narrower than its amount and line, which would overlap.
          className="grid shrink-0 grow basis-56 snap-start grid-cols-[minmax(min-content,1fr)_auto] content-start gap-x-3 gap-y-1 border-e px-4 py-3 last:border-e-0 sm:px-6"
        >
          <p className="col-start-1 text-xs text-muted-foreground">
            {figure.label}
          </p>
          {pending ? (
            <>
              <Skeleton className="col-start-1 h-7 w-36" />
              <Skeleton className="col-start-1 h-4 w-20" />
            </>
          ) : (
            <>
              <p className="col-start-1 whitespace-nowrap">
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
                <p className="col-start-1 text-xs text-muted-foreground">
                  {figure.note}
                </p>
              ) : null}
              {figure.series && figure.series.length > 1 ? (
                <Sparkline
                  values={figure.series}
                  tone="current"
                  className={cn(
                    "col-start-2 row-start-1 h-6 self-center rtl:-scale-x-100",
                    figure.note ? "row-span-3" : "row-span-2",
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
