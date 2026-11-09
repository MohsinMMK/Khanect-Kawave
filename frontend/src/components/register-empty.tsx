import type { ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { type MessageKey, useT } from "@/lib/i18n/i18n"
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
 * through `action`; a read-only one says who can act instead. A first-use
 * register may teach the task in up to three short numbered `steps`
 * (DESIGN.md, Onboarding); they never repeat the header's primary action.
 */
export function RegisterEmpty({
  icon,
  title,
  description,
  filtered = false,
  onClearFilters,
  readOnly = false,
  action,
  steps,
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
  /** How the first record comes about, shown only while nothing exists yet. */
  steps?: readonly MessageKey[]
}) {
  const t = useT()
  const teach = !filtered && !readOnly && steps && steps.length > 0
  const clear =
    filtered && onClearFilters ? (
      <Button type="button" variant="outline" onClick={onClearFilters}>
        {t("toolbar.clearFilters")}
      </Button>
    ) : null
  return (
    <Empty
      variant="page"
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
      {clear || action || teach ? (
        <EmptyContent>
          {teach ? (
            <ol
              aria-label={t("onboarding.empty.steps")}
              className="flex w-full animate-in flex-col gap-2 text-start text-muted-foreground duration-(--duration-moderate) ease-(--ease-enter) fade-in-0 slide-in-from-bottom-1 motion-reduce:animate-none"
            >
              {steps.map((step, index) => (
                <li className="flex items-start gap-2" key={step}>
                  <span
                    aria-hidden="true"
                    className="grid size-5 shrink-0 place-items-center rounded-full border text-xs text-foreground tabular-nums"
                  >
                    {index + 1}
                  </span>
                  <span>{t(step)}</span>
                </li>
              ))}
            </ol>
          ) : null}
          {clear}
          {action}
        </EmptyContent>
      ) : null}
    </Empty>
  )
}
