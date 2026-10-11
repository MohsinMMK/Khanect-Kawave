import type { ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Package01Icon } from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"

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
}

export type RecordsTableRowLink =
  | { to: "/documents/$documentId"; params: { documentId: string } }
  | { to: "/parties/$partyId"; params: { partyId: string } }
  | { to: "/devices/$deviceId"; params: { deviceId: string } }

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
  fixedLayout,
  density,
  scrollHint,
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
  /** Fixed table layout with stable header widths across filtering. */
  fixedLayout?: boolean
  density?: "default" | "compact" | "compact-mobile"
  /** Fade the clipped edge on phones when columns scroll sideways. */
  scrollHint?: boolean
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
      <TableHeader>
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
            >
              {column.header}
            </TableHead>
          ))}
          {rowActions ? <TableHead>Actions</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const link = rowLink?.(row)
          return (
            <TableRow key={row.id}>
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
