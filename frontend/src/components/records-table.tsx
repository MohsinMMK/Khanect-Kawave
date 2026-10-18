import type { MouseEvent, ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  ArrowUpDownIcon,
  Package01Icon,
} from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"

import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"

export type RecordsTableColumn<T> = {
  id: string
  header: string
  cell: (row: T) => ReactNode
  hideOnMobile?: boolean
  /** Hidden below 1280px; fold its value into another cell there. */
  hideBelowWide?: boolean
  kind?: "status" | "actions" | "default"
  width?: "identity" | "compact" | "money"
  wrap?: boolean
  numeric?: boolean
  /** Makes the heading a sort button for this key (see `sort`). */
  sortKey?: string
}

/** The table's current order; the sorted heading shows its direction. */
export type RecordsTableSort = { key: string; direction: "asc" | "desc" }

export type RecordsTableRowLink =
  | { to: "/documents/$documentId"; params: { documentId: string } }
  | { to: "/parties/$partyId"; params: { partyId: string } }
  | { to: "/devices/$deviceId"; params: { deviceId: string } }

/** Controls inside a row keep their own click; the row ignores them. */
const ROW_CLICK_IGNORE =
  "a, button, input, select, textarea, label, [role='menuitem'], [role='checkbox'], [data-row-click='ignore']"

function rowClickTarget(event: MouseEvent<HTMLTableRowElement>) {
  const target = event.target
  if (!(target instanceof Element)) return false
  if (target.closest(ROW_CLICK_IGNORE)) return false
  // Selecting text in a row is not a click on it.
  return !window.getSelection()?.toString()
}

export function RecordsTable<T extends { id: string }>({
  rows,
  columns,
  caption,
  emptyTitle,
  emptyDescription,
  emptyAction,
  emptyKind,
  rowLink,
  rowLinkColumn,
  rowActions,
  onRowClick,
  selectedRowId,
  fixedLayout,
  density,
  scrollHint,
  dividers = true,
  sort,
  onSortChange,
}: {
  rows: T[]
  columns: RecordsTableColumn<T>[]
  caption?: string
  emptyTitle: string
  emptyDescription: string
  emptyAction?: ReactNode
  emptyKind?: "nothing-yet" | "no-results" | "read-only"
  rowLink?: (row: T) => RecordsTableRowLink
  /** Header and link text for the row-link column (default "Open"). */
  rowLinkColumn?: { header: string; label: (row: T) => string }
  rowActions?: (row: T) => ReactNode
  /**
   * Clicking the row's empty space (not a link, button or field in it) opens
   * the row, such as a side panel. Keep a link or button in the row for
   * keyboard and screen reader users; this is a pointer shortcut.
   */
  onRowClick?: (row: T) => void
  /** The row shown elsewhere (for example in a side panel) is marked. */
  selectedRowId?: string
  /** Fixed table layout with stable header widths across filtering. */
  fixedLayout?: boolean
  density?: "default" | "compact" | "compact-mobile" | "register"
  /** Fade the clipped edge on phones when columns scroll sideways. */
  scrollHint?: boolean
  /** Lines under the header and between rows; off draws the table without lines. */
  dividers?: boolean
  sort?: RecordsTableSort
  /** A sortable heading was chosen; the caller decides the direction. */
  onSortChange?: (key: string) => void
}) {
  if (rows.length === 0)
    return (
      <Empty className="min-h-64" kind={emptyKind}>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{emptyTitle}</EmptyTitle>
          <EmptyDescription>{emptyDescription}</EmptyDescription>
        </EmptyHeader>
        {emptyAction ? <EmptyContent>{emptyAction}</EmptyContent> : null}
      </Empty>
    )

  return (
    <Table
      density={density}
      scrollHint={scrollHint}
      className={cn("min-w-full", fixedLayout && "md:table-fixed")}
    >
      {caption ? <caption className="sr-only">{caption}</caption> : null}
      <TableHeader variant={dividers ? "default" : "borderless"}>
        <TableRow>
          {rowLink ? (
            <TableHead>{rowLinkColumn?.header ?? "Open"}</TableHead>
          ) : null}
          {columns.map((column) => (
            <TableHead
              key={column.id}
              variant="records"
              columnWidth={column.width}
              hideOnMobile={column.hideOnMobile}
              hideBelowWide={column.hideBelowWide}
              numeric={column.numeric}
              aria-sort={
                column.sortKey && onSortChange
                  ? sort?.key === column.sortKey
                    ? sort.direction === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                  : undefined
              }
            >
              {column.sortKey && onSortChange ? (
                <SortHeading
                  label={column.header}
                  direction={
                    sort?.key === column.sortKey ? sort.direction : undefined
                  }
                  onSort={() => onSortChange(column.sortKey!)}
                />
              ) : (
                column.header
              )}
            </TableHead>
          ))}
          {rowActions ? <TableHead>Actions</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const link = rowLink?.(row)
          return (
            <TableRow
              key={row.id}
              variant={dividers ? "default" : "borderless"}
              data-state={selectedRowId === row.id ? "selected" : undefined}
              className={onRowClick ? "cursor-pointer" : undefined}
              onClick={
                onRowClick
                  ? (event) => {
                      if (rowClickTarget(event)) onRowClick(row)
                    }
                  : undefined
              }
            >
              {link ? (
                <TableCell variant="records" wrap>
                  <Link
                    to={link.to}
                    params={link.params}
                    className="whitespace-nowrap underline underline-offset-4"
                  >
                    {rowLinkColumn?.label(row) ?? "Open"}
                  </Link>
                </TableCell>
              ) : null}
              {columns.map((column) => (
                <TableCell
                  key={column.id}
                  variant="records"
                  columnWidth={column.width}
                  hideOnMobile={column.hideOnMobile}
                  hideBelowWide={column.hideBelowWide}
                  numeric={column.numeric}
                  wrap={
                    column.kind === "status" ||
                    column.kind === "actions" ||
                    Boolean(column.wrap)
                  }
                >
                  {/* Call render callbacks directly to retain input identity. */}
                  {column.cell(row)}
                </TableCell>
              ))}
              {rowActions ? (
                <TableCell variant="records" wrap>
                  {rowActions(row)}
                </TableCell>
              ) : null}
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function SortHeading({
  label,
  direction,
  onSort,
}: {
  label: string
  direction: "asc" | "desc" | undefined
  onSort: () => void
}) {
  return (
    <Button
      type="button"
      variant="column-sort"
      size="column-sort"
      aria-label={`Sort by ${label}`}
      onClick={onSort}
    >
      {label}
      <HugeiconsIcon
        icon={
          direction === "asc"
            ? ArrowUp01Icon
            : direction === "desc"
              ? ArrowDown01Icon
              : ArrowUpDownIcon
        }
        aria-hidden="true"
        data-icon="inline-end"
        className={direction ? undefined : "opacity-40"}
      />
    </Button>
  )
}
