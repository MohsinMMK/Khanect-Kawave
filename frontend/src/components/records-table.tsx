import { useContext, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowLeft02Icon,
  ArrowRight02Icon,
  ArrowUp01Icon,
  ArrowUpDownIcon,
  Cancel01Icon,
  Package01Icon,
  SortByDown02Icon,
  SortByUp02Icon,
  ViewOffSlashIcon,
} from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"

import { DataTableFrame } from "@/components/data-table-frame"
import { RecordList } from "@/components/record-list"
import {
  recordListFacts,
  rowClickTarget,
  type RecordListFacts,
} from "@/components/record-list-model"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useLanguage, useT, type Translate } from "@/lib/i18n/i18n"
import { RegisterLayoutContext } from "@/lib/register-layout"

export type RecordsTableColumn<T> = {
  id: string
  header: string
  cell: (row: T) => ReactNode
  /** The record's picture: before the cell in a table, beside both lines in a List. */
  media?: (row: T) => ReactNode
  kind?: "status" | "actions" | "default"
  width?: "identity" | "compact" | "money"
  wrap?: boolean
  numeric?: boolean
  /** Makes the heading a sort button for this key (see `sort`). */
  sortKey?: string
  /** The heading menu offers Hide column (see `columnMenu`). */
  hideable?: boolean
  /**
   * The cell's value in a downloaded file (CSV, Excel, PDF), as plain text or
   * a number. Left out, the text found inside `cell` is used.
   */
  exportValue?: (row: T) => string | number
}

/** The table's current order; the sorted heading shows its direction. */
export type RecordsTableSort = { key: string; direction: "asc" | "desc" }

/**
 * Heading menus for a register whose viewer arranges its columns: sort a
 * column either way or drop its sort, move it one place, or hide it.
 */
export type RecordsTableColumnMenu = {
  /** `null` drops this column's sort, returning to the register's default. */
  onSort: (key: string, direction: "asc" | "desc" | null) => void
  onMove: (columnId: string, offset: -1 | 1) => void
  onHide: (columnId: string) => void
}

type RecordsTableRowLink =
  | { to: "/documents/$documentId"; params: { documentId: string } }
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
  onRowClick,
  selectedRowId,
  density,
  scrollHint,
  fit = true,
  pager,
  sort,
  onSortChange,
  columnMenu,
  footer,
  columnFit,
  pinFirstColumn,
  listFacts,
}: {
  rows: T[]
  columns: RecordsTableColumn<T>[]
  caption?: string
  /**
   * The empty state's title. Leave it out when the caller shows its own
   * empty state (such as `RegisterEmpty`) in place of the table; with no
   * rows and no title the table renders nothing.
   */
  emptyTitle?: string
  /** One short sentence under the empty title; left out, none shows. */
  emptyDescription?: string
  /** The empty state's action; shown only with `emptyTitle`. */
  emptyAction?: ReactNode
  emptyKind?: "nothing-yet" | "no-results" | "read-only"
  /**
   * Adds a leading link column. A row with nowhere to go returns `null`
   * and its cell stays blank.
   */
  rowLink?: (row: T) => RecordsTableRowLink | null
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
  density?: "default" | "compact" | "compact-mobile" | "register"
  /** Fade the clipped edge on phones when columns scroll sideways. */
  scrollHint?: boolean
  /**
   * The table fills the height the page leaves and scrolls inside its own
   * frame, with the column headings in view (see `DataTableFrame`). A
   * register page keeps this on; a table inside a sheet turns it off and
   * keeps only the grid lines.
   */
  fit?: boolean
  /** The `TablePager` under a fitted table; ignored without `fit`. */
  pager?: ReactNode
  sort?: RecordsTableSort
  /** A sortable heading was chosen; the caller decides the direction. */
  onSortChange?: (key: string) => void
  /** Every heading opens a column menu instead of sorting on click. */
  columnMenu?: RecordsTableColumnMenu
  /** A summary line under the rows, such as the register's total. */
  footer?: ReactNode
  /** Columns as wide as their content (see `Table`'s `columnFit`). */
  columnFit?: boolean
  /**
   * The first column (the record's name) stays in view while the others
   * scroll sideways, and the far edge fades (see `Table`'s `pinStart`).
   */
  pinFirstColumn?: boolean
  /**
   * What a row says when the viewer shows this register as a List; left out,
   * it comes from `columns`.
   */
  listFacts?: RecordListFacts<T>
}) {
  const t = useT()
  const layout = useContext(RegisterLayoutContext)
  if (rows.length === 0)
    return emptyTitle === undefined ? null : (
      <Empty className="min-h-64" kind={emptyKind}>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{emptyTitle}</EmptyTitle>
          {emptyDescription ? (
            <EmptyDescription>{emptyDescription}</EmptyDescription>
          ) : null}
        </EmptyHeader>
        {emptyAction ? <EmptyContent>{emptyAction}</EmptyContent> : null}
      </Empty>
    )

  if (fit && layout === "list" && !rowLink)
    return (
      <DataTableFrame label={caption} sideways={false} pager={pager}>
        <RecordList
          rows={rows}
          facts={listFacts ?? recordListFacts(columns)}
          caption={caption}
          onRowClick={onRowClick}
          selectedRowId={selectedRowId}
          rowActions={rowActions}
          footer={footer}
        />
      </DataTableFrame>
    )

  // Pinning needs the first column to lead; with a row link column in
  // front nothing pins, so keep the phone edge fade instead.
  const pinStart = pinFirstColumn === true && !rowLink
  const table = (
    <Table
      grid
      inFrame={fit}
      density={density}
      scrollHint={scrollHint}
      columnFit={columnFit}
      pinStart={pinStart}
      className="min-w-full"
    >
      {caption ? <caption className="sr-only">{caption}</caption> : null}
      <TableHeader>
        <TableRow>
          {rowLink ? (
            <TableHead>{rowLinkColumn?.header ?? t("table.open")}</TableHead>
          ) : null}
          {columns.map((column, index) => (
            <TableHead
              key={column.id}
              variant="records"
              columnWidth={column.width}
              numeric={column.numeric}
              pinned={pinFirstColumn && !rowLink && index === 0}
              aria-sort={
                column.sortKey && (onSortChange || columnMenu)
                  ? sort?.key === column.sortKey
                    ? sort.direction === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                  : undefined
              }
            >
              {columnMenu ? (
                <ColumnMenu
                  column={column}
                  direction={
                    column.sortKey && sort?.key === column.sortKey
                      ? sort.direction
                      : undefined
                  }
                  // A pinned first column stays first: it does not move, and
                  // no other column moves in front of it.
                  movable={!(pinFirstColumn && !rowLink && index === 0)}
                  first={
                    index === 0 ||
                    (pinFirstColumn === true && !rowLink && index === 1)
                  }
                  last={index === columns.length - 1}
                  menu={columnMenu}
                />
              ) : column.sortKey && onSortChange ? (
                <SortHeading
                  label={column.header}
                  direction={
                    sort?.key === column.sortKey ? sort.direction : undefined
                  }
                  onSort={() => onSortChange(column.sortKey!)}
                  t={t}
                />
              ) : (
                column.header
              )}
            </TableHead>
          ))}
          {rowActions ? <TableHead>{t("table.actions")}</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const link = rowLink?.(row)
          return (
            <TableRow
              key={row.id}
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
              {rowLink ? (
                <TableCell variant="records" wrap>
                  {link ? (
                    <Link
                      to={link.to}
                      params={link.params}
                      className={buttonVariants({
                        variant: "link",
                        size: "text-link",
                      })}
                    >
                      {rowLinkColumn?.label(row) ?? t("table.open")}
                    </Link>
                  ) : null}
                </TableCell>
              ) : null}
              {columns.map((column, index) => (
                <TableCell
                  key={column.id}
                  variant="records"
                  columnWidth={column.width}
                  numeric={column.numeric}
                  pinned={pinFirstColumn && !rowLink && index === 0}
                  wrap={
                    column.kind === "status" ||
                    column.kind === "actions" ||
                    Boolean(column.wrap)
                  }
                >
                  {/* Call render callbacks directly to retain input identity. */}
                  {column.media ? (
                    <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
                      {column.media(row)}
                      {column.cell(row)}
                    </span>
                  ) : (
                    column.cell(row)
                  )}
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
      {footer ? (
        <TableFooter variant="register">
          <TableRow>
            <TableCell
              variant="records"
              wrap={pinFirstColumn}
              colSpan={
                columns.length + (rowLink ? 1 : 0) + (rowActions ? 1 : 0)
              }
            >
              {/* Stays in view with the pinned column while the rest scrolls. */}
              {pinFirstColumn ? (
                <span className="sticky start-3 inline-block">{footer}</span>
              ) : (
                footer
              )}
            </TableCell>
          </TableRow>
        </TableFooter>
      ) : null}
    </Table>
  )
  if (!fit) return table
  return (
    <DataTableFrame
      label={caption}
      pinStart={pinStart}
      scrollHint={scrollHint}
      pager={pager}
    >
      {table}
    </DataTableFrame>
  )
}

function ColumnMenu<T>({
  column,
  direction,
  movable,
  first,
  last,
  menu,
}: {
  column: RecordsTableColumn<T>
  direction: "asc" | "desc" | undefined
  movable: boolean
  first: boolean
  last: boolean
  menu: RecordsTableColumnMenu
}) {
  const t = useT()
  // Columns run from the reading start: in Arabic an earlier place is to
  // the right, so the words and arrows follow the page direction.
  const rtl = useLanguage() === "ar"
  const sortKey = column.sortKey
  // A pinned heading with nothing to sort or hide has no menu.
  if (!movable && !sortKey && !column.hideable) return column.header
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="column-sort"
            size="column-sort"
            aria-label={t("table.columnOptions", { label: column.header })}
          />
        }
      >
        {column.header}
        <HugeiconsIcon
          icon={
            direction === "asc"
              ? ArrowUp01Icon
              : direction === "desc"
                ? ArrowDown01Icon
                : sortKey
                  ? ArrowUpDownIcon
                  : ArrowDown01Icon
          }
          aria-hidden="true"
          data-icon="inline-end"
          // An unsorted heading shows its menu mark faintly; a heading
          // that cannot sort shows it only on hover.
          className={
            direction
              ? undefined
              : sortKey
                ? "opacity-40"
                : "opacity-0 group-hover/button:opacity-40 group-focus-visible/button:opacity-40"
          }
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        {sortKey ? (
          <>
            <DropdownMenuGroup>
              <DropdownMenuRadioGroup
                value={direction ?? "none"}
                onValueChange={(next: "asc" | "desc" | "none") => {
                  if (next !== "none") menu.onSort(sortKey, next)
                  else if (direction) menu.onSort(sortKey, null)
                }}
              >
                <DropdownMenuRadioItem value="asc" closeOnClick>
                  <HugeiconsIcon icon={SortByUp02Icon} aria-hidden="true" />
                  {t("table.ascending")}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="desc" closeOnClick>
                  <HugeiconsIcon icon={SortByDown02Icon} aria-hidden="true" />
                  {t("table.descending")}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="none" closeOnClick>
                  <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
                  {t("table.noSorting")}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            {movable || column.hideable ? <DropdownMenuSeparator /> : null}
          </>
        ) : null}
        {movable ? (
          <DropdownMenuGroup>
            <DropdownMenuItem
              disabled={first}
              onClick={() => menu.onMove(column.id, -1)}
            >
              <HugeiconsIcon
                icon={rtl ? ArrowRight02Icon : ArrowLeft02Icon}
                aria-hidden="true"
              />
              {t(rtl ? "table.moveRight" : "table.moveLeft")}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={last}
              onClick={() => menu.onMove(column.id, 1)}
            >
              <HugeiconsIcon
                icon={rtl ? ArrowLeft02Icon : ArrowRight02Icon}
                aria-hidden="true"
              />
              {t(rtl ? "table.moveLeft" : "table.moveRight")}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        ) : null}
        {column.hideable ? (
          <>
            {movable ? <DropdownMenuSeparator /> : null}
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => menu.onHide(column.id)}>
                <HugeiconsIcon icon={ViewOffSlashIcon} aria-hidden="true" />
                {t("table.hideColumn")}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SortHeading({
  label,
  direction,
  onSort,
  t,
}: {
  label: string
  direction: "asc" | "desc" | undefined
  onSort: () => void
  t: Translate
}) {
  return (
    <Button
      type="button"
      variant="column-sort"
      size="column-sort"
      aria-label={t("table.sortBy", { label })}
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
