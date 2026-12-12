import { useContext, type ReactNode } from "react"
import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
} from "@/components/ui/empty"
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control"
import { Skeleton } from "@/components/ui/skeleton"
import { SectionTitle } from "@/components/workspace-heading"
import { useT } from "@/lib/i18n/i18n"

import type { CardPeriod } from "./dashboard-catalogue"
import { CardChromeContext } from "./dashboard-chrome"

/**
 * A card's title: one small heading for every card. A figure's title is
 * muted (`muted`): a quiet label over the figure, which is what the eye
 * reads, so it is a plain heading rather than a restyled SectionTitle.
 */
export function CardTitle({
  muted = false,
  children,
}: {
  muted?: boolean
  children: ReactNode
}) {
  if (muted)
    return (
      <h2 className="min-w-0 truncate text-sm text-muted-foreground">
        {children}
      </h2>
    )
  return (
    <SectionTitle size="sm" className="truncate">
      {children}
    </SectionTitle>
  )
}

/**
 * A chart or list card: its title row (44px, the title, then the period
 * switch and a link to where the figures live), then the body, which fills
 * the card's height.
 */
export function CardFrame({
  title,
  actions,
  children,
  className,
}: {
  title: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  const { editBar } = useContext(CardChromeContext)
  return (
    <div className={cn("flex h-full min-h-0 flex-col", className)}>
      <div className="flex min-h-11 items-center justify-between gap-2 ps-4 pe-3">
        <CardTitle>{title}</CardTitle>
        <div className="flex shrink-0 items-center gap-1">
          {editBar ?? actions}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">{children}</div>
    </div>
  )
}

/** A small period switch on a card, such as 3M, 6M, 12M. */
export function PeriodSwitch({
  title,
  periods,
  value,
  onChange,
}: {
  title: string
  periods: readonly CardPeriod[]
  value: string
  onChange: (value: string) => void
}) {
  const t = useT()
  return (
    <SegmentedControl
      size="sm"
      role="group"
      aria-label={t("dashboard.period", { title })}
    >
      {periods.map((period) => (
        <SegmentedControlItem
          key={period.value}
          aria-pressed={period.value === value}
          data-pressed={period.value === value ? "" : undefined}
          onClick={() => onChange(period.value)}
        >
          {t(period.label)}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  )
}

/** A link at a card's end: "Invoices ›". It stays on phones. */
export function CardLink({ to, label }: { to: string; label: string }) {
  return (
    <Button variant="link" size="text-link" render={<Link to={to} />}>
      {label}
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        aria-hidden="true"
        className="rtl:-scale-x-100"
      />
    </Button>
  )
}

/**
 * The body of a card whose data is loading, failed, empty or not served yet.
 * Failed, empty and not served all sit in the middle of the card; a failed
 * load offers Try again.
 */
export function CardState({
  state,
  emptyText,
  onRetry,
}: {
  state: "loading" | "error" | "missing" | "empty"
  emptyText?: string
  onRetry?: () => void
}) {
  const t = useT()
  if (state === "loading")
    return (
      <div aria-hidden="true" className="flex flex-1 flex-col gap-3 pt-1">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="min-h-16 w-full flex-1" />
      </div>
    )
  return (
    <Empty
      variant="compact"
      kind={state === "error" ? undefined : "nothing-yet"}
    >
      <EmptyHeader>
        <EmptyDescription>
          {state === "error"
            ? t("dashboard.unavailable")
            : state === "missing"
              ? t("dashboard.notYet")
              : emptyText}
        </EmptyDescription>
      </EmptyHeader>
      {state === "error" && onRetry ? (
        <EmptyContent>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t("dashboard.retry")}
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  )
}
