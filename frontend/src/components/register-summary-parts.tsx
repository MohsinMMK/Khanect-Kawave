import type { CSSProperties, ReactNode } from "react"

import type { BoardColumnPages } from "@/components/board-column"
import { CompactEmpty } from "@/components/compact-empty"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Item } from "@/components/ui/item"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { cn } from "@/lib/utils"

/**
 * The count beside a register group: the server's count and amount when they
 * cover what the group lists, otherwise what has loaded.
 */
export function RegisterCount({
  total,
  loaded,
  hasMore,
}: {
  total: { count: number; amount: string } | undefined
  loaded: number
  hasMore: boolean
}) {
  if (total)
    return (
      <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
        <Badge variant="outline">{total.count}</Badge>
        <MoneyText value={total.amount} />
      </span>
    )
  return (
    <Badge variant="outline">
      {loaded}
      {hasMore ? "+" : ""}
    </Badge>
  )
}

/** A register's Cards view: the filtered list as a grid of cards. */
export function RegisterCards<T extends { id: string }>({
  label,
  pages,
  rows,
  hasMore,
  empty,
  renderCard,
  loadMoreLabel,
  loadingLabel,
  loadError,
}: {
  label: string
  pages: BoardColumnPages
  rows: readonly T[]
  hasMore: boolean
  /** Shown when the list has no cards. */
  empty: ReactNode
  renderCard: (row: T) => ReactNode
  loadMoreLabel: string
  loadingLabel: string
  /** Said when loading another page fails. */
  loadError?: string
}) {
  return (
    <QueryGate
      isPending={pages.isPending}
      error={pages.isFetchNextPageError ? null : pages.error}
      onRetry={() => void pages.refetch()}
    >
      {rows.length ? (
        <ul
          aria-label={label}
          className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
        >
          {rows.map((row) => (
            <li key={row.id} className="flex">
              {renderCard(row)}
            </li>
          ))}
        </ul>
      ) : (
        empty
      )}
      <LoadMoreRecords
        hasMore={hasMore}
        pending={pages.isFetchingNextPage}
        onLoad={() => void pages.fetchNextPage()}
        label={loadMoreLabel}
        pendingLabel={loadingLabel}
      />
      {loadError && pages.isFetchNextPageError ? (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      ) : null}
    </QueryGate>
  )
}

/** What one row of a short list shows. */
export type RegisterShortRow = {
  number: string
  status: ReactNode
  detail: string
  amount: string
}

/** An overview's short list: a titled panel of up to five records. */
export function RegisterShortList<T extends { id: string }>({
  title,
  pages,
  rows,
  empty,
  selectedId,
  onOpen,
  describe,
}: {
  title: string
  pages: Pick<BoardColumnPages, "isPending" | "error" | "refetch">
  rows: readonly T[]
  empty: string
  selectedId: string | undefined
  onOpen: (row: T) => void
  describe: (row: T) => RegisterShortRow
}) {
  return (
    <RecordPanel
      render={<section />}
      aria-label={title}
      padding="default"
      spacing="compact"
      className="flex flex-col"
    >
      <SectionTitle size="sm">{title}</SectionTitle>
      <QueryGate
        isPending={pages.isPending}
        error={pages.error}
        onRetry={() => void pages.refetch()}
      >
        {rows.length ? (
          <ul className="flex flex-col divide-y divide-border">
            {rows.slice(0, 5).map((row) => {
              const { number, status, detail, amount } = describe(row)
              return (
                <li key={row.id}>
                  <Item
                    render={<button type="button" />}
                    variant="list-row"
                    size="row-flush"
                    interactive="text"
                    className="justify-between"
                    aria-pressed={selectedId === row.id}
                    onClick={() => onOpen(row)}
                  >
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="flex min-w-0 items-center gap-2">
                        <bdi className="font-medium">{number}</bdi>
                        {status}
                      </span>
                      <bdi
                        dir="auto"
                        className="truncate text-xs text-muted-foreground"
                      >
                        {detail}
                      </bdi>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      <MoneyText value={amount} />
                    </span>
                  </Item>
                </li>
              )
            })}
          </ul>
        ) : (
          <CompactEmpty kind="nothing-yet">{empty}</CompactEmpty>
        )}
      </QueryGate>
    </RecordPanel>
  )
}

/** One share of a split bar. */
export type RegisterSplitPart = {
  key: string
  label: string
  count: number
  /** The bar segment's background class. */
  fill: string
  /** The icon or dot beside the label. */
  mark: ReactNode
}

const SPLIT_LEGEND_COLUMNS = {
  3: "grid-cols-3",
  5: "grid-cols-2 sm:grid-cols-5",
} as const

/**
 * An overview's split: how many records sit in each part, as a bar and a
 * legend of shares. Shows nothing when there are no records.
 */
export function RegisterSplitBar({
  label,
  title,
  unit,
  parts,
  columns,
}: {
  label: string
  title: string
  /** The word for what is counted, beside the total. */
  unit: { one: string; many: string }
  parts: readonly RegisterSplitPart[]
  columns: keyof typeof SPLIT_LEGEND_COLUMNS
}) {
  const total = parts.reduce((sum, part) => sum + part.count, 0)
  if (total === 0) return null
  return (
    <RecordPanel
      render={<section />}
      aria-label={label}
      padding="default"
      spacing="compact"
      className="flex flex-col"
    >
      <div className="flex items-baseline justify-between gap-3">
        <SectionTitle size="sm">{title}</SectionTitle>
        <span className="text-xs text-muted-foreground tabular-nums">
          {total} {total === 1 ? unit.one : unit.many}
        </span>
      </div>
      <div aria-hidden="true" className="flex h-2 w-full gap-1 overflow-hidden">
        {parts.map((part) =>
          part.count ? (
            <span
              key={part.key}
              className={cn("h-full grow-(--split-share)", part.fill)}
              style={{ "--split-share": part.count } as CSSProperties}
            />
          ) : null
        )}
      </div>
      <ul className={cn("grid gap-2 text-sm", SPLIT_LEGEND_COLUMNS[columns])}>
        {parts.map((part) => (
          <li key={part.key} className="flex min-w-0 items-center gap-2">
            {part.mark}
            <span className="truncate">{part.label}</span>
            <span className="ms-auto text-muted-foreground tabular-nums">
              {Math.round((part.count / total) * 100)}%
            </span>
          </li>
        ))}
      </ul>
    </RecordPanel>
  )
}
