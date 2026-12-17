import { useState, type ReactNode } from "react"
import { Download01Icon } from "@hugeicons/core-free-icons"

import { DatabaseFrame } from "@/components/ui/database"

import {
  DatabaseBoard,
  DatabaseBoardLane,
  DatabaseGallery,
  DatabaseList,
  type DatabaseFace,
} from "./database-layouts"
import {
  boardOptions,
  downloadDatabaseRows,
  shownRows,
  viewColumns,
  type DatabaseAddAction,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseRowDetail,
  type DatabaseTree,
} from "./database-model"
import {
  DatabaseSelectionAction,
  DatabaseSelectionBar,
} from "./database-selection-bar"
import { useDatabaseBranches } from "./database-tree"
import { useUnfolded } from "./use-unfolded"
import { DatabaseTable, type DatabaseTotals } from "./database-table"
import type { DatabaseViews } from "./use-database-views"

type DatabaseRegisterProps<R> = {
  /** The register's name: the frame's label and a download's file name. */
  label: string
  /** What a row is, singular and plural: ["device", "devices"]. */
  noun: readonly [string, string]
  views: DatabaseViews
  columns: readonly DatabaseColumn<R>[]
  filters?: readonly DatabaseFilter[]
  groups?: readonly DatabaseGroup<R>[]
  /** The rows the view shows, already searched, filtered and sorted. */
  rows: readonly R[]
  rowId: (row: R) => string
  /** The row's name, for screen readers ("Select Galaxy S24"). */
  rowLabel: (row: R) => string
  face: (row: R) => DatabaseFace
  /** Void, archived or closed rows read quieter in the table. */
  rowMuted?: (row: R) => boolean
  /** The record open in the side peek. */
  peekId?: string | null
  /**
   * Leave out when a row has nothing to open (a read-only report): the
   * Open button and the row press go away.
   */
  onOpen?: (row: R) => void
  /** False for a read-only report: rows cannot be dragged into another order. */
  reorderable?: boolean
  /** New under the rows; leave out when the viewer may not add. */
  onNew?: () => void
  newLabel?: string
  /** "New property" in the table header's "+" (one or several); see `DatabaseTable`. */
  addProperty?: DatabaseAddAction | readonly DatabaseAddAction[]
  /** A new search or view is loading: the last rows stay, dimmed. */
  loading?: boolean
  /** The first load has not answered yet. */
  pending?: boolean
  /** What an empty view says (no rows, no matches, or a failed load). */
  empty: ReactNode
  /** Under the rows, such as Load more. */
  after?: ReactNode
  /**
   * The rows are not every record (another page can load): footer Sums
   * and Averages say "of loaded rows". See `DatabaseTable`.
   */
  partial?: boolean
  /**
   * A board whose lanes load their own server pages. Without it a board
   * view splits the loaded rows by the view's group.
   */
  board?: ReactNode
  /** Screen-reader words for the board (how to move a card). */
  boardHint?: string
  /** More actions for the ticked rows, after Download. */
  selectionActions?: (rows: R[]) => ReactNode
  /**
   * The table's rows unfold to their real children, to any depth, such as
   * a brand to its products and a product to its items (`DatabaseTree` in
   * `database-model.ts`). List, Gallery and Board show the top rows only.
   */
  tree?: DatabaseTree<R>
  /** The table's rows unfold to an inner area, such as an invoice's lines. */
  detail?: DatabaseRowDetail<R>
  /** Table only: each top row shows its number (see `DatabaseTable`). */
  rowNumbers?: boolean
  /** Table only: the server's totals line over every record. */
  totals?: DatabaseTotals
  /** One of several registers on a page (see `DatabaseFrame`). */
  section?: boolean
}

/**
 * A register's body on the shared database (DESIGN.md "Database views"):
 * the frame, the open view's layout (table, list, gallery or board) and
 * the selection bar for ticked rows, with Download. Ticked rows belong to
 * the open table view: another view drops them, and rows a filter or
 * search hides leave the bar. Pages describe their columns, filters,
 * groups and views; the toolbar and side peek sit around this.
 */
export function DatabaseRegister<R>({
  label,
  noun,
  views,
  columns,
  filters = [],
  groups = [],
  rows,
  rowId,
  rowLabel,
  face,
  rowMuted,
  peekId = null,
  onOpen,
  reorderable = true,
  onNew,
  newLabel = "New",
  addProperty,
  loading = false,
  pending = false,
  empty,
  after,
  partial = false,
  board,
  boardHint,
  selectionActions,
  tree,
  detail,
  rowNumbers = false,
  totals,
  section = false,
}: DatabaseRegisterProps<R>) {
  const view = views.active
  const [selected, setSelected] = useState<string[]>([])
  const [selectionView, setSelectionView] = useState(view.id)
  if (selectionView !== view.id) {
    setSelectionView(view.id)
    setSelected([])
  }
  const { unfolded, setUnfolded } = useUnfolded()
  // Nesting shows in the table only, and only while the view's Sub-items
  // switch is on.
  const activeTree =
    view.layout === "table" && view.subItems !== false ? tree : undefined
  const branches = useDatabaseBranches({
    rows,
    rowId,
    tree: activeTree,
    unfolded,
  })
  // The table's rows as shown: top rows and their unfolded children.
  const tableRows = shownRows(rows, rowId, activeTree, unfolded, branches)
  const shownSelected =
    view.layout === "table"
      ? selected.filter((id) => tableRows.some((entry) => entry.id === id))
      : []
  const selectedRows = tableRows
    .filter((entry) => shownSelected.includes(entry.id))
    .map((entry) => entry.row)
  const group = groups.find((option) => option.id === view.group) ?? null
  const boardGroup =
    view.layout === "board" ? (group ?? groups[0] ?? null) : null
  const shownEmpty = rows.length || pending ? undefined : empty
  const layout = {
    views,
    columns,
    rows,
    rowId,
    face,
    onOpen,
    peekId,
    group,
    onNew: onNew ? () => onNew() : undefined,
    newLabel,
    empty: shownEmpty,
    after,
    label,
  }

  return (
    <DatabaseFrame
      aria-label={label}
      section={section}
      overlay={
        <DatabaseSelectionBar
          count={shownSelected.length}
          noun={noun}
          onClear={() => setSelected([])}
        >
          <DatabaseSelectionAction
            icon={Download01Icon}
            label="Download"
            disabled={!selectedRows.length}
            onClick={() =>
              downloadDatabaseRows(
                label,
                viewColumns(columns, view),
                selectedRows
              )
            }
          />
          {selectionActions?.(selectedRows)}
        </DatabaseSelectionBar>
      }
      loading={loading}
      data-layout={view.layout}
    >
      {boardGroup ? (
        (board ?? (
          <DatabaseBoard
            group={boardGroup}
            label={`${label} by ${boardGroup.label.toLocaleLowerCase()}`}
            after={after}
            hint={boardHint}
          >
            {boardOptions(boardGroup, rows).map((option) => (
              <DatabaseBoardLane
                key={option.value || "none"}
                option={option}
                rows={rows.filter((row) => boardGroup.of(row) === option.value)}
                rowId={rowId}
                face={face}
                views={views}
                columns={columns}
                onOpen={onOpen}
                peekId={peekId}
                onNew={onNew}
                newLabel={newLabel}
                empty={`No ${noun[1]}`}
              />
            ))}
          </DatabaseBoard>
        ))
      ) : view.layout === "list" ? (
        <DatabaseList {...layout} />
      ) : view.layout === "gallery" ? (
        <DatabaseGallery {...layout} />
      ) : (
        <DatabaseTable
          views={views}
          columns={columns}
          rows={rows}
          rowId={rowId}
          rowLabel={rowLabel}
          filters={filters}
          groups={groups}
          selected={shownSelected}
          onSelect={setSelected}
          peekId={peekId}
          onOpen={onOpen}
          reorderable={reorderable}
          onNew={onNew ? () => onNew() : undefined}
          newLabel={newLabel}
          addProperty={addProperty}
          rowMuted={rowMuted}
          empty={pending ? `Loading ${noun[1]}…` : empty}
          after={after}
          partial={partial}
          tree={tree}
          detail={detail}
          branches={branches}
          unfolded={unfolded}
          onUnfoldedChange={setUnfolded}
          rowNumbers={rowNumbers}
          totals={totals}
        />
      )}
    </DatabaseFrame>
  )
}
