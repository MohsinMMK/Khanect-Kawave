import type { ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

/**
 * A register's empty state (the Customers standard): the workspace icon,
 * the title as a heading and at most one short sentence. A filtered
 * register offers Clear filters; a first-use one may offer its next step
 * through `action`; a read-only one says who can act instead.
 */
export function RegisterEmpty({
  icon,
  title,
  description,
  filtered = false,
  onClearFilters,
  readOnly = false,
  action,
}: {
  icon: IconSvgElement
  title: string
  /** One short sentence at most; a first-use empty state usually has none. */
  description?: string
  /** Search or filters hide every row; shows Clear filters. */
  filtered?: boolean
  /** Required for Clear filters to show. */
  onClearFilters?: () => void
  /** Nothing yet and this person cannot add the first record. */
  readOnly?: boolean
  /**
   * The next step on a first-use register, such as a button that starts
   * the first record. The header keeps its own primary action, so this is
   * usually an outline button for a secondary path.
   */
  action?: ReactNode
}) {
  const clear =
    filtered && onClearFilters ? (
      <Button type="button" variant="outline" onClick={onClearFilters}>
        Clear filters
      </Button>
    ) : null
  return (
    <Empty
      className="min-h-64"
      kind={filtered ? "no-results" : readOnly ? "read-only" : "nothing-yet"}
    >
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={icon} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle role="heading" aria-level={2}>
          {title}
        </EmptyTitle>
        {description ? (
          <EmptyDescription>{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {clear || action ? (
        <EmptyContent>
          {clear}
          {action}
        </EmptyContent>
      ) : null}
    </Empty>
  )
}
