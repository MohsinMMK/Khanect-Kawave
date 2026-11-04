import type { ComponentProps, ReactNode } from "react"

import { LoadMoreRecords } from "@/components/load-more-records"
import { QueryGate } from "@/components/query-state"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"

/**
 * A register's board: it fills the height the page leaves, as a table does
 * (`data-table-area`, see index.css), so on a phone it ends above the dock.
 * The columns sit in a row that scrolls sideways and snaps from one to the
 * next on a phone; each column's cards scroll inside it.
 */
export function Board(props: ComponentProps<"div">) {
  return (
    <div data-table-area className="flex min-h-40 min-w-0 flex-1 flex-col">
      <div
        role="region"
        className="flex min-h-0 min-w-0 flex-1 snap-x snap-mandatory flex-row gap-3 overflow-x-auto overscroll-x-contain"
        {...props}
      />
    </div>
  )
}

/** The part of an infinite query a column reads. */
export type BoardColumnPages = {
  isPending: boolean
  error: unknown
  isFetchNextPageError: boolean
  isFetchingNextPage: boolean
  refetch: () => unknown
  fetchNextPage: () => unknown
}

/**
 * One column of a register's board: a muted panel under a 44px heading row
 * (icon, name, count) on the column's own side padding, then its cards, the
 * words for an empty column and Load more, which scroll under the heading.
 * Other props, such as drop handlers, go on the panel.
 */
export function BoardColumn<T extends { id: string }>({
  title,
  icon,
  count,
  pages,
  rows,
  hasMore,
  empty,
  renderCard,
  itemProps,
  ...panel
}: Omit<ComponentProps<typeof RecordPanel>, "title" | "children"> & {
  title: string
  icon?: ReactNode
  count: ReactNode
  pages: BoardColumnPages
  rows: readonly T[]
  hasMore: boolean
  /** Said when the column has no cards. */
  empty: ReactNode
  renderCard: (row: T) => ReactNode
  /** Props for a card's list item, such as dragging. */
  itemProps?: (row: T) => ComponentProps<"li">
}) {
  return (
    <RecordPanel
      render={<section />}
      variant="muted"
      padding="column"
      spacing="compact"
      className="flex max-h-full min-h-0 w-[82vw] max-w-96 min-w-64 shrink-0 snap-start flex-col sm:w-72 lg:w-auto lg:flex-1"
      {...panel}
    >
      {/* The row's own space below replaces the panel's gap. */}
      <div className="-mb-3 flex h-11 shrink-0 items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          {icon}
          <SectionTitle size="sm" level={3} className="truncate">
            {title}
          </SectionTitle>
        </span>
        {count}
      </div>
      {/* `relative` keeps screen-reader-only words inside this scroller. */}
      <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain">
        <QueryGate
          isPending={pages.isPending}
          error={pages.isFetchNextPageError ? null : pages.error}
          onRetry={() => void pages.refetch()}
        >
          {rows.length ? (
            <ul className="flex flex-col gap-2">
              {rows.map((row) => (
                <li key={row.id} {...itemProps?.(row)}>
                  {renderCard(row)}
                </li>
              ))}
            </ul>
          ) : (
            <RecordPanel render={<p />} padding="sm" tone="subdued">
              {empty}
            </RecordPanel>
          )}
          <LoadMoreRecords
            hasMore={hasMore}
            pending={pages.isFetchingNextPage}
            onLoad={() => void pages.fetchNextPage()}
          />
          {pages.isFetchNextPageError ? (
            <p role="alert" className="text-sm text-destructive">
              More could not be loaded. Use Load more to retry.
            </p>
          ) : null}
        </QueryGate>
      </div>
    </RecordPanel>
  )
}

/** A record as a card that opens it, in a board column or the Cards view. */
export function BoardCard(
  props: Omit<
    ComponentProps<typeof RecordPanel>,
    "render" | "padding" | "spacing" | "interactive" | "className"
  >
) {
  return (
    <RecordPanel
      render={<button type="button" />}
      padding="sm"
      spacing="tight"
      interactive="card"
      className="flex min-h-28 w-full flex-col text-start"
      {...props}
    />
  )
}
