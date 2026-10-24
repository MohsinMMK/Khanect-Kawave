import { useId, type ReactNode } from "react"

import { SectionTitle } from "@/components/workspace-heading"

/** One labelled value in a Console fact list. */
export type ConsoleFact = {
  label: string
  value: ReactNode
  /** A short line under the value, such as when the oldest one started. */
  hint?: ReactNode
}

/**
 * A titled list of label–value rows, as on the Overview, Email and System
 * pages: one bordered list, labels muted at the start, values at the end.
 */
export function ConsoleFacts({
  title,
  rows,
}: {
  title: string
  rows: readonly ConsoleFact[]
}) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3">
      <SectionTitle id={titleId} size="sm">
        {title}
      </SectionTitle>
      <dl className="flex min-w-0 flex-col divide-y rounded-lg border">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex min-h-11 min-w-0 items-center justify-between gap-3 px-3 py-2 text-sm md:min-h-9"
          >
            <dt className="min-w-0 truncate text-muted-foreground">
              {row.label}
            </dt>
            <dd className="flex min-w-0 flex-col items-end text-end">
              <span className="font-medium tabular-nums">{row.value}</span>
              {row.hint ? (
                <span className="truncate text-xs text-muted-foreground">
                  {row.hint}
                </span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
