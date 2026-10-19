import type { ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { DatePickerField } from "@/components/date-picker-field"
import { LoadMoreRecords } from "@/components/load-more-records"
import { QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
  type RecordsTableSort,
} from "@/components/records-table"
import { StatusDot } from "@/components/register-cells"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import type { RegisterRecordStatus } from "@/lib/api-registers"
import { registerFooter } from "@/components/records-table-notices"
import { recordStatusLabel, type useRegisterPages } from "./register-state"

/**
 * The register List, its empty state, the date range Filters fields and
 * the record status dot, shared by the Payments, Expenses and Trade-ins
 * registers (state and words live in `register-state.ts`).
 */

/**
 * A register's List: loading and retry, the table (or the empty state),
 * Load more and the failed-next-page notice, as the Customers list shows them.
 */
export function RegisterList<R extends { id: string }>({
  register,
  columns,
  caption,
  empty,
  selectedId,
  onOpen,
  sort,
  columnMenu,
  noun,
  recovery,
}: {
  register: ReturnType<typeof useRegisterPages<R>>
  columns: RecordsTableColumn<R>[]
  caption: string
  empty: ReactNode
  selectedId: string | undefined
  onOpen: (row: R) => void
  sort: RecordsTableSort
  columnMenu: RecordsTableColumnMenu
  /** Singular and plural, for example ["payment", "payments"]. */
  noun: readonly [string, string]
  recovery: string
}) {
  const { pages, rows, total, hasMore } = register
  return (
    <QueryGate
      isPending={pages.isPending}
      error={pages.isFetchNextPageError ? null : pages.error}
      onRetry={() => void pages.refetch()}
      recovery={recovery}
    >
      {rows.length === 0 ? (
        empty
      ) : (
        <RecordsTable
          density="register"
          dividers={false}
          rows={rows}
          columns={columns}
          caption={caption}
          emptyTitle={`No ${noun[1]}`}
          emptyDescription=""
          onRowClick={onOpen}
          selectedRowId={selectedId}
          sort={sort}
          columnMenu={columnMenu}
          columnFit
          pinFirstColumn
          footer={registerFooter(total, { one: noun[0], many: noun[1] })}
        />
      )}
      <LoadMoreRecords
        hasMore={hasMore}
        pending={pages.isFetchingNextPage}
        onLoad={() => void pages.fetchNextPage()}
        label={`Load more ${noun[1]}`}
        pendingLabel={`Loading ${noun[1]}…`}
      />
      {pages.isFetchNextPageError ? (
        <p role="alert" className="text-sm text-destructive">
          More {noun[1]} could not be loaded. Use Load more {noun[1]} to retry.
        </p>
      ) : null}
    </QueryGate>
  )
}

/** A register's empty state; filtered registers offer Clear filters. */
export function RegisterEmpty({
  icon,
  title,
  description,
  filtered,
  onClearFilters,
}: {
  icon: IconSvgElement
  title: string
  /** One short sentence at most; a first-use empty state has none. */
  description?: string
  filtered: boolean
  onClearFilters: () => void
}) {
  return (
    <Empty className="min-h-64" kind={filtered ? "no-results" : "nothing-yet"}>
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
      {filtered ? (
        <EmptyContent>
          <Button type="button" variant="outline" onClick={onClearFilters}>
            Clear filters
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  )
}

/** The From and To business dates inside a register's Filters. */
export function DateRangeFields({
  idPrefix,
  from,
  to,
  onChange,
}: {
  idPrefix: string
  from: string | undefined
  to: string | undefined
  onChange: (patch: { from?: string; to?: string }) => void
}) {
  return (
    <>
      <DatePickerField
        id={`${idPrefix}-from`}
        label="From"
        value={from ?? ""}
        maxDate={to}
        onChange={(value) => onChange({ from: value || undefined })}
      />
      <DatePickerField
        id={`${idPrefix}-to`}
        label="To"
        value={to ?? ""}
        minDate={from}
        onChange={(value) => onChange({ to: value || undefined })}
      />
    </>
  )
}

/** Saved or Cancelled, as a dot and a word. */
export function RecordStatusDot({ status }: { status: RegisterRecordStatus }) {
  return (
    <StatusDot tone={status === "cancelled" ? "destructive" : "success"}>
      {recordStatusLabel(status)}
    </StatusDot>
  )
}
