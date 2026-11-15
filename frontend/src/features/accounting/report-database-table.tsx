import { useCallback, useMemo, useState, type ReactNode } from "react"
import type { IconSvgElement } from "@hugeicons/react"

import { DatabaseRegister } from "@/components/database/database-register"
import { DatabaseTable } from "@/components/database/database-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { LoadMoreRecords } from "@/components/load-more-records"
import { RegisterEmpty } from "@/components/register-empty"
import { DatabaseFrame } from "@/components/ui/database"

import { fixedShapeColumns, useFixedShapeViews } from "./fixed-shape"

/*
 * Accounting reports' tables on the shared database (DESIGN.md "Database
 * views") in the fixed shape (`fixed-shape.ts`): rows and columns keep the
 * report's order for everyone and in downloads, and the column menu only
 * freezes, wraps and resizes. No row opens, moves or sorts.
 */

/** One statement section (Assets, Income…), inside the statement page. */
export function StatementDatabaseTable<R>({
  label,
  storageKey,
  columns,
  rows,
  rowId,
  rowLabel,
  empty,
}: {
  /** The table's name, for screen readers. */
  label: string
  /** Where the viewer's widths, wrap and frozen column are kept. */
  storageKey: string
  columns: readonly DatabaseColumn<R>[]
  rows: readonly R[]
  rowId: (row: R) => string
  /** The row's name, for screen readers. */
  rowLabel: (row: R) => string
  empty: ReactNode
}) {
  const views = useFixedShapeViews(storageKey, label)
  const fixedColumns = useMemo(() => fixedShapeColumns(columns), [columns])
  return (
    <DatabaseFrame inline aria-label={label}>
      <DatabaseTable
        inline
        views={views}
        columns={fixedColumns}
        rows={rows}
        rowId={rowId}
        rowLabel={rowLabel}
        reorderable={false}
        empty={empty}
      />
    </DatabaseFrame>
  )
}

const PAGE_SIZE = 50

const recordId = (row: { id: string }) => row.id

/**
 * A report list loaded whole (party balances, a ledger account's entries,
 * valued stock): 50 rows at a time under Load more, and Download for
 * ticked rows in the report's own columns.
 */
export function ReportDatabaseTable<R extends { id: string }>({
  label,
  noun,
  storageKey,
  columns,
  rows,
  rowLabel,
  emptyIcon,
  emptyTitle,
  emptyDescription,
  resetKey = "",
}: {
  /** The list's name: the frame's label and a download's file name. */
  label: string
  noun: readonly [string, string]
  /** Where the viewer's widths, wrap and frozen column are kept. */
  storageKey: string
  columns: readonly DatabaseColumn<R>[]
  rows: readonly R[]
  /** The row's name for screen readers. */
  rowLabel: (row: R) => string
  emptyIcon: IconSvgElement
  emptyTitle: string
  emptyDescription?: string
  /** A new value shows the first rows again (another report, a new search). */
  resetKey?: string
}) {
  const views = useFixedShapeViews(storageKey, label)
  const fixedColumns = useMemo(() => fixedShapeColumns(columns), [columns])
  const face = useCallback((row: R) => ({ title: rowLabel(row) }), [rowLabel])
  const [paging, setPaging] = useState({ key: resetKey, count: PAGE_SIZE })
  const shownCount = paging.key === resetKey ? paging.count : PAGE_SIZE
  const hasMore = rows.length > shownCount

  return (
    <DatabaseRegister
      label={label}
      noun={noun}
      views={views}
      columns={fixedColumns}
      rows={rows.slice(0, shownCount)}
      rowId={recordId}
      rowLabel={rowLabel}
      face={face}
      reorderable={false}
      // Only the first rows show under Load more: footer sums say so.
      partial={hasMore}
      empty={
        <RegisterEmpty
          icon={emptyIcon}
          title={emptyTitle}
          description={emptyDescription}
        />
      }
      after={
        <LoadMoreRecords
          hasMore={hasMore}
          pending={false}
          onLoad={() =>
            setPaging({ key: resetKey, count: shownCount + PAGE_SIZE })
          }
        />
      }
    />
  )
}
