import { useState, type ReactNode } from "react"
import { Download01Icon } from "@hugeicons/core-free-icons"

import { DatabaseFrame } from "@/components/ui/database"
import { SectionTitle } from "@/components/workspace-heading"

import {
  downloadDatabaseRows,
  type DatabaseColumn,
  type DatabaseRowProps,
} from "./database-model"
import {
  DatabaseSelectionAction,
  DatabaseSelectionBar,
} from "./database-selection-bar"
import { DatabaseStackedRows } from "./database-stacked-rows"
import { DatabaseTable } from "./database-table"
import {
  useDatabaseInlineView,
  type DatabaseInlineView,
} from "./use-database-inline-view"
import { useStackedRows } from "./use-stacked-rows"

/*
 * A read-only table inside a record's tab or section (a statement's lines,
 * an order's reserved stock): the register's table without its toolbar,
 * tabs, tick boxes or Open. Its column menu still renames, sorts, hides,
 * resizes and moves columns, kept in this browser under `storageKey`, and
 * its footer still totals a column. `onOpen`, when a row stands for a
 * record of its own (a due document), gives each row an Open button.
 * `sortInBrowser` orders the rows by the column menu's sort, for a list the
 * screen loaded whole (a till's records).
 *
 * Options, all off unless given:
 * - `peekId`: the row whose record is open beside the table, marked.
 * - `frozen`: a column id that stays put while the table scrolls sideways
 *   (the first view's; the column menu can change it).
 * - `after`: inside the frame under the rows, such as an "Add" row.
 * - `rowProps(row)`: extra `data-` attributes or a title on a row.
 * - `download`: tick boxes, and a bar under the table that downloads the
 *   ticked rows as CSV in the view's columns.
 * - `title`, `actions`: a head over the table, its name and row count and
 *   then the table's own actions (New), for a table that is a page's main
 *   content. With `flush` the table has no box around it and sits on the
 *   page like the register's.
 * - `stackOnPhones`: below 36rem each row stacks, its name and then each
 *   column as a labelled row (`DatabaseStackedRows`).
 */
type DatabaseInlineTableProps<R> = {
  /** The table's name, for screen readers and its first view. */
  label: string
  storageKey: string
  columns: readonly DatabaseColumn<R>[]
  rows: readonly R[]
  rowId: (row: R) => string
  /** The row's name, for screen readers. */
  rowLabel: (row: R) => string
  /** What the table says when it has no rows. */
  empty: ReactNode
  /** Under the table, such as "Total: 3 reservations". */
  footer?: ReactNode
  /** Opens the record a row stands for; leave out when it has none. */
  onOpen?: (row: R) => void
  /** Sort the rows here by the column menu's sort (a list loaded whole). */
  sortInBrowser?: boolean
  /** The row whose record is open beside the table. */
  peekId?: string | null
  /** A column id that stays put while the table scrolls sideways. */
  frozen?: string
  /** Inside the frame under the rows. */
  after?: ReactNode
  rowProps?: (row: R) => DatabaseRowProps
  /** Tick boxes and Download for the ticked rows. */
  download?: {
    /** What a row is, singular and plural: ["line", "lines"]. */
    noun: readonly [string, string]
  }
  /** Stack each row below 36rem instead of scrolling sideways. */
  stackOnPhones?: boolean
  /** The table's name, shown over it with the row count. */
  title?: string
  /** The table's own actions, at the end of its head. */
  actions?: ReactNode
  /** No box around the table: it is the page's own content. */
  flush?: boolean
  /**
   * The view the screen already worked out with `useDatabaseInlineView`
   * (same `storageKey`, `columns` and `rows`), so its count and Download
   * follow the rows and columns the table shows.
   */
  inlineView?: DatabaseInlineView<R>
}

/**
 * Without `inlineView` the table works its view out itself; with it, the
 * screen did (`useDatabaseInlineView`) to count or download the same rows.
 */
export function DatabaseInlineTable<R>(props: DatabaseInlineTableProps<R>) {
  return props.inlineView ? (
    <InlineTableBody {...props} inlineView={props.inlineView} />
  ) : (
    <OwnViewInlineTable {...props} />
  )
}

function OwnViewInlineTable<R>(props: DatabaseInlineTableProps<R>) {
  const inlineView = useDatabaseInlineView(props)
  return <InlineTableBody {...props} inlineView={inlineView} />
}

function InlineTableBody<R>({
  label,
  columns,
  rows,
  rowId,
  rowLabel,
  empty,
  footer,
  onOpen,
  peekId = null,
  after,
  rowProps,
  download,
  stackOnPhones = false,
  title,
  actions,
  flush = false,
  inlineView,
}: DatabaseInlineTableProps<R> & { inlineView: DatabaseInlineView<R> }) {
  const { views, shown, columns: shownColumns } = inlineView
  const [ticked, setTicked] = useState<string[]>([])
  const { ref, stacked } = useStackedRows(stackOnPhones)

  // A row that has left the list is no longer ticked.
  const selected = ticked.filter((id) => rows.some((row) => rowId(row) === id))
  const onSelect = download ? setTicked : undefined

  return (
    <div ref={ref} className="flex min-w-0 flex-col gap-2">
      {title || actions ? (
        <div className="flex min-h-9 min-w-0 items-center gap-2 md:min-h-8">
          {title ? (
            <SectionTitle size="sm" level={3} className="min-w-0 truncate">
              {title}
            </SectionTitle>
          ) : null}
          {title ? (
            <span className="text-sm text-muted-foreground tabular-nums">
              {rows.length}
            </span>
          ) : null}
          <div className="ms-auto flex shrink-0 items-center gap-1">
            {actions}
          </div>
        </div>
      ) : null}
      {stacked ? (
        <DatabaseStackedRows
          label={label}
          columns={shownColumns}
          rows={shown}
          rowId={rowId}
          rowLabel={(row) => rowLabel(row)}
          rowProps={rowProps}
          empty={empty}
          peekId={peekId}
          onOpen={onOpen}
          after={after}
          selected={selected}
          onSelect={onSelect}
        />
      ) : (
        <DatabaseFrame inline flush={flush} aria-label={label}>
          <DatabaseTable
            inline
            views={views}
            columns={columns}
            rows={shown}
            rowId={rowId}
            rowLabel={rowLabel}
            rowProps={rowProps}
            reorderable={false}
            empty={empty}
            peekId={peekId}
            onOpen={onOpen}
            after={after}
            selected={selected}
            onSelect={onSelect}
          />
        </DatabaseFrame>
      )}
      {download ? (
        <DatabaseSelectionBar
          inline
          count={selected.length}
          noun={download.noun}
          onClear={() => setTicked([])}
        >
          <DatabaseSelectionAction
            icon={Download01Icon}
            label="Download"
            onClick={() =>
              downloadDatabaseRows(
                label,
                shownColumns,
                shown.filter((row) => selected.includes(rowId(row)))
              )
            }
          />
        </DatabaseSelectionBar>
      ) : null}
      {footer ? (
        <p className="text-xs text-muted-foreground">{footer}</p>
      ) : null}
    </div>
  )
}
