import { useMemo } from "react"
import { InboxIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"

import { DocumentActionsMenu } from "@/components/document-actions-menu"
import { cn } from "@/lib/utils"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Item } from "@/components/ui/item"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { QuoteStatusBadge } from "@/components/document-status-badges"
import type { SalesWorkKind, SalesWorkSummary } from "@/lib/types"
import {
  QUOTE_STAGES,
  stageMatches,
  type PlanningView,
  type StageFilter,
} from "./quotes-filters"

function kindLabel(kind: SalesWorkKind): string {
  return kind === "held_cart"
    ? "Held sale"
    : kind === "quotation"
      ? "Quote"
      : "Sales order"
}

/**
 * No records at all is a first-run invitation (the header's New quote is the
 * action, so it is not repeated here); otherwise filters hide every record.
 */
function PlanningEmpty({
  hasItems,
  onClear,
}: {
  hasItems: boolean
  onClear: () => void
}) {
  return (
    <Empty className="min-h-64" kind={hasItems ? "no-results" : "nothing-yet"}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={InboxIcon} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle role="heading" aria-level={2}>
          {hasItems ? "No matching quotes" : "Create your first quote"}
        </EmptyTitle>
        <EmptyDescription>
          {hasItems
            ? "Try another number, customer, type or stage. Held sales are in New sale › Held."
            : "Quotes you save appear here. Nothing is reserved or recorded until you invoice. Held sales are in New sale › Held."}
        </EmptyDescription>
      </EmptyHeader>
      {hasItems ? (
        <EmptyContent>
          <Button type="button" variant="outline" onClick={onClear}>
            Clear filters
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  )
}

/**
 * The quotes register's records in table or board view. Search, the Stage
 * and Type filters and the view switch live in the page header
 * (`WorkspaceToolbar` in `quotes-page.tsx`); this component applies them.
 */
export function QuotesBrowser({
  items,
  pending,
  error,
  onRetry,
  planningView,
  search,
  kindFilter,
  stageFilter,
  onClearFilters,
  onDuplicate,
  duplicating = false,
}: {
  items: SalesWorkSummary[]
  pending: boolean
  error: unknown
  onRetry: () => void
  planningView: PlanningView
  search: string
  kindFilter: SalesWorkKind | "all"
  stageFilter: StageFilter
  /** Resets search, type and stage together (no-match empty state). */
  onClearFilters: () => void
  /** Duplicates a record into a new draft (table rows' Actions menu). */
  onDuplicate?: (id: string) => void
  duplicating?: boolean
}) {
  const matchingKindAndSearch = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return items
      .filter(
        (item) =>
          (kindFilter === "all" || item.kind === kindFilter) &&
          (!query ||
            `${item.work_number} ${item.party_name ?? "Walk-in customer"}`
              .toLocaleLowerCase()
              .includes(query))
      )
      .sort(
        (left, right) =>
          right.updated_at.localeCompare(left.updated_at) ||
          right.work_number.localeCompare(left.work_number)
      )
  }, [items, kindFilter, search])
  const visible = matchingKindAndSearch.filter((item) =>
    stageMatches(item.status, stageFilter)
  )
  const visibleStages =
    stageFilter === "all"
      ? QUOTE_STAGES
      : QUOTE_STAGES.filter((stage) => stage.value === stageFilter)

  return (
    <section className="flex min-w-0 flex-1 flex-col gap-4" aria-label="Quotes">
      {kindFilter === "held_cart" ? (
        <p className="text-sm text-muted-foreground" role="status">
          Older held sales are kept here. New ones are in New sale › Held.
        </p>
      ) : null}
      <QueryGate isPending={pending} error={error} onRetry={onRetry}>
        {visible.length === 0 ? (
          <PlanningEmpty
            hasItems={
              items.length > 0 ||
              Boolean(search.trim()) ||
              kindFilter !== "all" ||
              stageFilter !== "all"
            }
            onClear={onClearFilters}
          />
        ) : planningView === "table" ? (
          <div className="min-w-0" role="region" aria-label="Table view">
            <div
              className={cn(
                "hidden grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,.7fr)_minmax(0,1fr)] gap-4 px-3 py-3 text-xs font-medium text-foreground/75 lg:grid",
                // Leave room for each row's Actions menu (icon-sm plus gap).
                onDuplicate && "lg:me-9"
              )}
            >
              <span>Number / customer</span>
              <span>Type</span>
              <span>Status</span>
              <span>Items</span>
              <span className="text-end">Total</span>
            </div>
            <ul className="flex flex-col gap-1">
              {visible.map((item) => (
                <li key={item.id} className="flex min-w-0 items-center gap-1">
                  <Item
                    size="sm"
                    render={
                      <Link to="/quotes/$workId" params={{ workId: item.id }} />
                    }
                    aria-label={`Open ${item.work_number}, ${kindLabel(item.kind)} for ${item.party_name ?? "Walk-in customer"}`}
                    className="grid min-h-20 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-4 text-start motion-reduce:transition-none lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,.7fr)_minmax(0,1fr)]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">
                        {item.work_number}
                      </span>
                      <span className="mt-1 block truncate text-foreground/75">
                        {item.party_name ?? "Walk-in customer"}
                      </span>
                      <span className="mt-1 block text-xs text-foreground/70 lg:hidden">
                        {kindLabel(item.kind)} · {item.line_count}{" "}
                        {item.line_count === 1 ? "item" : "items"}
                      </span>
                    </span>
                    <span className="hidden text-foreground/75 lg:block">
                      {kindLabel(item.kind)}
                    </span>
                    <span className="hidden lg:block">
                      <QuoteStatusBadge
                        status={item.status}
                        revisionState={item.quote_state}
                      />
                    </span>
                    <span className="hidden text-foreground/75 lg:block">
                      {item.line_count}
                    </span>
                    <span className="flex min-w-0 flex-col items-end gap-2 text-end">
                      <MoneyText value={item.total} />
                      <span className="lg:hidden">
                        <QuoteStatusBadge
                          status={item.status}
                          revisionState={item.quote_state}
                        />
                      </span>
                    </span>
                  </Item>
                  {onDuplicate ? (
                    <DocumentActionsMenu
                      trigger="row"
                      label={`Actions for ${item.work_number}`}
                      disabled={duplicating}
                      groups={[
                        {
                          id: "copy",
                          actions: [
                            {
                              id: "duplicate",
                              label: "Duplicate quote",
                              onSelect: () => onDuplicate(item.id),
                            },
                          ],
                        },
                      ]}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-3">
            <div
              className="flex min-w-0 snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain pb-3"
              role="region"
              aria-label="Board view"
            >
              {visibleStages.map((stage) => {
                const stageItems = visible.filter((item) =>
                  stage.statuses.includes(item.status)
                )
                return (
                  <RecordPanel
                    key={stage.value}
                    render={<section />}
                    aria-label={`${stage.label} stage`}
                    variant="muted"
                    padding="sm"
                    className="flex w-[82vw] max-w-80 min-w-60 shrink-0 snap-start flex-col gap-3 sm:w-64 lg:w-56"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <SectionTitle size="sm">{stage.label}</SectionTitle>
                      <span className="text-xs text-foreground/70 tabular-nums">
                        {stageItems.length}
                      </span>
                    </div>
                    {stageItems.length ? (
                      <ul className="flex flex-col gap-2">
                        {stageItems.map((item) => (
                          <li key={item.id}>
                            <RecordPanel
                              render={
                                <Link
                                  to="/quotes/$workId"
                                  params={{ workId: item.id }}
                                />
                              }
                              aria-label={`Open ${item.work_number}, ${kindLabel(item.kind)} for ${item.party_name ?? "Walk-in customer"}`}
                              padding="sm"
                              className="flex min-h-32 w-full flex-col gap-2 text-start transition-colors outline-none hover:border-primary/50 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                            >
                              <span className="flex w-full items-start justify-between gap-2">
                                <span className="font-medium break-all">
                                  {item.work_number}
                                </span>
                                {stage.value === "closed" ||
                                stage.value === "cancelled" ||
                                item.quote_state === "declined" ? (
                                  <QuoteStatusBadge
                                    status={item.status}
                                    revisionState={item.quote_state}
                                  />
                                ) : null}
                              </span>
                              <span className="max-w-full truncate text-foreground/75">
                                {item.party_name ?? "Walk-in customer"}
                              </span>
                              <span className="text-xs text-foreground/70">
                                {kindLabel(item.kind)} · {item.line_count}{" "}
                                {item.line_count === 1 ? "item" : "items"}
                              </span>
                              <span className="mt-auto font-medium">
                                <MoneyText value={item.total} />
                              </span>
                            </RecordPanel>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <RecordPanel
                        render={<p />}
                        padding="sm"
                        className="text-foreground/70"
                      >
                        Nothing at this stage.
                      </RecordPanel>
                    )}
                  </RecordPanel>
                )
              })}
            </div>
          </div>
        )}
      </QueryGate>
      {!pending && !error && visible.length ? (
        <p className="text-xs text-foreground/70" aria-live="polite">
          {visible.length} {visible.length === 1 ? "record" : "records"}
        </p>
      ) : null}
    </section>
  )
}
