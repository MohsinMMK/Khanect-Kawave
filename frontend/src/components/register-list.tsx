import type { ReactNode } from "react"

import { QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
  type RecordsTableSort,
} from "@/components/records-table"
import { SettlingRows } from "@/components/settling-rows"
import { TablePager, type TablePagerProps } from "@/components/table-pager"

/** What `useRegisterPage` and `useCursorPages` return for a paged List. */
export type PagedRegister<R> = {
  query: { isPending: boolean; refetch: () => unknown }
  rows: R[]
  settling: boolean
  pager: TablePagerProps
  /** The error to show instead of the register (none while rows are kept). */
  error: unknown
  area: (element: HTMLElement | null) => void
}

/**
 * A register's List, shared by the Customers standard: loading and retry,
 * then the table (or the empty state) with its pager. A page that fails
 * after rows were shown keeps them and the pager (Try again sits in the
 * pager) instead of replacing the register with an alert.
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
  recovery,
}: {
  register: PagedRegister<R>
  columns: RecordsTableColumn<R>[]
  caption: string
  empty: ReactNode
  selectedId: string | undefined
  onOpen: (row: R) => void
  sort?: RecordsTableSort
  columnMenu?: RecordsTableColumnMenu
  recovery: string
}) {
  const { query, rows, settling, pager, area, error } = register
  return (
    <div ref={area} className="flex flex-col gap-4">
      <QueryGate
        loading="table"
        isPending={query.isPending}
        error={error}
        onRetry={() => void query.refetch()}
        recovery={recovery}
      >
        {rows.length === 0 ? (
          empty
        ) : (
          <SettlingRows settling={settling}>
            <RecordsTable
              density="register"
              rows={rows}
              columns={columns}
              caption={caption}
              onRowClick={onOpen}
              selectedRowId={selectedId}
              sort={sort}
              columnMenu={columnMenu}
              columnFit
              pinFirstColumn
              pager={<TablePager {...pager} />}
            />
          </SettlingRows>
        )}
      </QueryGate>
    </div>
  )
}
