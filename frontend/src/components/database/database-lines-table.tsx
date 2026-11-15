import { useId, useState, type ReactNode } from "react"

import {
  DatabaseFrame,
  DatabaseNewButton,
  DatabaseRemoveButton,
} from "@/components/ui/database"
import { cn } from "@/lib/utils"

import { DatabaseCellContext } from "./database-lines-model"
import {
  makeView,
  viewColumns,
  type DatabaseCalc,
  type DatabaseColumn,
  type DatabaseRowProps,
} from "./database-model"
import { DatabaseStackedRows } from "./database-stacked-rows"
import { DatabaseTable } from "./database-table"
import { useStackedRows } from "./use-stacked-rows"
import { useDatabaseViews } from "./use-database-views"

/**
 * The shared lines table: the lines of a document (a transfer's items, an
 * invoice's or a purchase's lines, a journal's postings), drawn with the
 * register's table and cells but without view tabs, tick boxes or Open.
 *
 * Contract
 * - Controlled: the parent owns the lines and their order. Rows come in;
 *   `onAdd`, `onRemove` and `onMove` go out. The table holds no document
 *   logic: no defaults, no maths, no validation rules of its own.
 * - Columns are the shared `DatabaseColumn`s, their cells the shared cells
 *   (`DatabaseTextCell`, `DatabaseSelectCell`, `DatabaseNumberCell`,
 *   `DatabaseQuantityCell`, `DatabaseMoneyCell`, `DatabasePickerCell`,
 *   `DatabaseReadCell`). The first column is the line's name. Columns are
 *   never sorted here (the order is the document's); the header menu still
 *   renames, hides (never a `locked` column), resizes, wraps and moves
 *   them, kept in this browser under `storageKey`, and the footer still
 *   calculates (`calcs` sets the ones a document starts with, such as
 *   `{ amount: "sum" }`).
 * - Add: "Add line" under the rows (`onAdd`). Remove: the bin at the end of
 *   the line's name cell (`onRemove`; `canRemove` keeps a last line).
 *   Reorder: the gutter's handle, by drag or ↑/↓ (`onMove(id, to)`, `to`
 *   counted without the moved line; `moveLine` from
 *   `database-lines-model.ts` applies it).
 * - Keyboard: ↑/↓ move to the same column in the next line, Tab to the
 *   next cell, Enter keeps the focus, Escape puts back the cell's value.
 * - Problems: `errors(row)` gives a message per column id. That cell is
 *   marked invalid, names the message and shows it under itself
 *   (role=alert). A line-wide problem (`lineError(row)`, or `errors` on the
 *   name column) shows under the line's name.
 * - `readOnly` (a posted document): the same look, every shared cell only
 *   shows, and there is no add, remove or reorder.
 * - `totals`: figures under the table, end-aligned (`DatabaseLinesTotals`).
 * - Phones: below 36rem each line stacks (`DatabaseStackedRows`), its name
 *   first and then each column as a labelled row, so nothing scrolls
 *   sideways. Move up and Move down beside the name reorder there.
 * - `rowProps(row)`: extra `data-` attributes or a title on a line.
 *
 * Usage
 * ```tsx
 * <DatabaseLinesTable
 *   label="Transfer lines"
 *   storageKey="transfer-draft-lines"
 *   columns={columns}          // DatabaseColumn<Line>[], item column first
 *   rows={lines}
 *   rowId={(line) => line.local_id}
 *   rowLabel={(_line, index) => `item ${index + 1}`}
 *   errors={(line) => ({ item: problems.get(line.local_id) })}
 *   onAdd={() => setLines((all) => [...all, emptyLine()])}
 *   onRemove={(id) => setLines((all) => all.filter((l) => l.local_id !== id))}
 *   canRemove={() => lines.length > 1}
 *   onMove={(id, to) => setLines((all) => moveLine(all, (l) => l.local_id, id, to))}
 *   readOnly={posted}
 *   totals={<DatabaseLinesTotals rows={[{ label: "Total", value: "QAR 10.00" }]} />}
 * />
 * ```
 */
export function DatabaseLinesTable<R>({
  label,
  storageKey,
  columns,
  rows,
  rowId,
  rowLabel,
  readOnly = false,
  onAdd,
  addLabel = "Add line",
  onRemove,
  canRemove,
  onMove,
  errors,
  lineError,
  rowProps,
  calcs,
  empty = "No lines yet.",
  totals,
  footer,
}: {
  /** The table's name, for screen readers and its view. */
  label: string
  storageKey: string
  columns: readonly DatabaseColumn<R>[]
  rows: readonly R[]
  rowId: (row: R) => string
  /** A line's name, for screen readers: "Remove {name}", "Move {name}". */
  rowLabel: (row: R, index: number) => string
  /** A posted document: cells only show; no add, remove or reorder. */
  readOnly?: boolean
  onAdd?: () => void
  addLabel?: string
  onRemove?: (id: string) => void
  /** False keeps the line (shown disabled), such as a document's last. */
  canRemove?: (row: R) => boolean
  /** `to` is the line's new place among the others. */
  onMove?: (id: string, to: number) => void
  /** A problem message per column id. */
  errors?: (row: R) => Partial<Record<string, string | undefined>> | undefined
  /** A problem with the whole line, shown under its name. */
  lineError?: (row: R) => string | undefined
  /** Extra attributes on a line, such as a `data-` mark its page finds. */
  rowProps?: (row: R) => DatabaseRowProps
  /** The footer calculations a new view starts with, by column id. */
  calcs?: Partial<Record<string, DatabaseCalc>>
  empty?: ReactNode
  /** Figures under the table, such as the subtotal and total. */
  totals?: ReactNode
  /** A note under everything, such as "Only the first 50 are listed." */
  footer?: ReactNode
}) {
  const base = useId()
  // `calcs` is where a new view starts: a later change does not reset it.
  const [defaults] = useState(() => [
    makeView({
      id: "lines",
      name: label,
      layout: "table",
      calcs: Object.fromEntries(
        Object.entries(calcs ?? {}).filter(([, calc]) => calc)
      ) as Record<string, DatabaseCalc>,
    }),
  ])
  const views = useDatabaseViews(storageKey, defaults)
  const { ref, stacked } = useStackedRows()

  const index = new Map(rows.map((row, at) => [rowId(row), at]))
  const editable = !readOnly
  const removable = editable && Boolean(onRemove)

  /** A cell inside its line: problem state, message and (first) the bin. */
  function lineCell(
    row: R,
    column: DatabaseColumn<R>,
    wrapped: boolean,
    first: boolean
  ) {
    const id = rowId(row)
    const at = index.get(id) ?? 0
    const own = errors?.(row)?.[column.id]
    const whole = first ? lineError?.(row) : undefined
    const error = own && whole ? `${own} ${whole}` : own || whole
    const errorId = `${base}-${id}-${column.id}-error`
    const name = rowLabel(row, at)
    return (
      <DatabaseCellContext.Provider
        value={{
          readOnly,
          invalid: Boolean(error),
          describedBy: error ? errorId : undefined,
        }}
      >
        <div
          data-invalid={error ? "" : undefined}
          className={cn(
            "relative flex min-w-0 flex-1 flex-col",
            first && removable && "pe-8"
          )}
        >
          {column.cell(row, wrapped)}
          {error ? (
            <p
              id={errorId}
              role="alert"
              className="px-2 pb-1.5 text-xs text-destructive"
            >
              {error}
            </p>
          ) : null}
          {first && removable ? (
            <DatabaseRemoveButton
              aria-label={`Remove ${name}`}
              disabled={canRemove ? !canRemove(row) : false}
              onClick={() => onRemove?.(id)}
            />
          ) : null}
        </div>
      </DatabaseCellContext.Provider>
    )
  }

  const lineColumns: DatabaseColumn<R>[] = columns.map((column, at) => ({
    ...column,
    sortable: false,
    filter: undefined,
    group: undefined,
    cell: (row, wrapped) => lineCell(row, column, wrapped, at === 0),
  }))

  const shownColumns = viewColumns(lineColumns, views.active)

  const addButton =
    editable && onAdd ? (
      <DatabaseNewButton shape={stacked ? "line" : "row"} onClick={onAdd}>
        {addLabel}
      </DatabaseNewButton>
    ) : null

  return (
    <div
      ref={ref}
      data-slot="database-lines"
      className="flex min-w-0 flex-col gap-2"
    >
      {stacked ? (
        <DatabaseStackedRows
          label={label}
          columns={shownColumns}
          rows={rows}
          rowId={rowId}
          rowLabel={rowLabel}
          rowProps={rowProps}
          empty={empty}
          onMove={editable ? onMove : undefined}
          after={addButton}
        />
      ) : (
        <DatabaseFrame inline aria-label={label}>
          <DatabaseTable
            inline
            views={views}
            columns={lineColumns}
            rows={rows}
            rowId={rowId}
            rowLabel={(row) => rowLabel(row, index.get(rowId(row)) ?? 0)}
            rowProps={rowProps}
            reorderable={editable && Boolean(onMove)}
            onMoveRow={(id, to) => onMove?.(id, to)}
            onNew={addButton ? () => onAdd?.() : undefined}
            newLabel={addLabel}
            empty={empty}
          />
        </DatabaseFrame>
      )}
      {totals}
      {footer ? (
        <p className="text-xs text-muted-foreground">{footer}</p>
      ) : null}
    </div>
  )
}

/** A document's figures under its lines: label and amount, end-aligned. */
export function DatabaseLinesTotals({
  rows,
}: {
  rows: readonly { label: ReactNode; value: ReactNode; strong?: boolean }[]
}) {
  return (
    <dl className="ms-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm">
      {rows.map((row, at) => (
        <div key={at} className="contents">
          <dt
            className={cn(
              "text-muted-foreground",
              row.strong && "font-medium text-foreground"
            )}
          >
            {row.label}
          </dt>
          <dd
            className={cn("text-end tabular-nums", row.strong && "font-medium")}
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
