import { useMemo } from "react"

import {
  makeView,
  type DatabaseColumn,
  type DatabaseView,
} from "@/components/database/database-model"
import {
  useDatabaseViews,
  type DatabaseViews,
} from "@/components/database/use-database-views"

/*
 * The fixed shape of an accounting report's tables (DESIGN.md "Database
 * views"; `shape: "fixed"` on `DatabaseView`). A statement reads the same
 * for everyone and in downloads: a trial balance or a profit and loss keeps
 * its rows and columns in the order the report gives them. The viewer may
 * change only what does not change the reading: column widths, wrapped
 * text, a frozen column and the footer's calculations. Layout, grouping,
 * sorting, column order, hidden columns, renamed columns, filters and the
 * rows' own order are never applied, even when an older saved view in this
 * browser still holds them, and nothing changes them.
 */

/** The view keys a fixed-shape table may change. */
const ADJUSTABLE = ["widths", "wrap", "frozen", "calcs", "collapsed"] as const
type Adjustable = (typeof ADJUSTABLE)[number]

/** The open view as a fixed-shape table shows it. */
export function fixedShapeView(view: DatabaseView): DatabaseView {
  return {
    ...view,
    layout: "table",
    filters: {},
    sort: null,
    sorts: [],
    rules: [],
    group: null,
    hidden: [],
    order: [],
    labels: {},
    rows: [],
    subItems: undefined,
    shape: "fixed",
  }
}

/** Keeps only the parts of a view change that leave the reading alone. */
export function adjustablePatch(
  patch: Partial<DatabaseView>
): Partial<Pick<DatabaseView, Adjustable>> {
  const kept: Partial<Pick<DatabaseView, Adjustable>> = {}
  for (const key of ADJUSTABLE) {
    if (key in patch) Object.assign(kept, { [key]: patch[key] })
  }
  return kept
}

/**
 * A register's views held to the fixed shape: one view, the table, and
 * every change that would reorder, regroup, hide or rename a no-op.
 * Widths, wrap, freezing and calculations pass through to the saved view.
 */
export function fixedShapeViews(views: DatabaseViews): DatabaseViews {
  const active = fixedShapeView(views.active)
  const ignore = () => {}
  return {
    ...views,
    views: [active],
    active,
    canShare: false,
    // Nothing about the view is the viewer's to rename, share or delete.
    locked: true,
    canAddView: false,
    canShareMore: false,
    select: ignore,
    update: (patch) => {
      const kept = adjustablePatch(patch)
      if (Object.keys(kept).length) views.update(kept)
    },
    setFilter: ignore,
    clearRules: ignore,
    toggleHidden: ignore,
    moveColumn: ignore,
    setOrder: ignore,
    moveRow: ignore,
    renameColumn: ignore,
    addView: ignore,
    duplicate: ignore,
    rename: ignore,
    setDefault: ignore,
    setShared: ignore,
    remove: ignore,
  }
}

/**
 * A report's columns for a fixed-shape table: none sorts, filters or
 * groups, and none can be hidden or renamed (`locked`), so the column menu
 * offers only freezing, wrap and resizing.
 */
export function fixedShapeColumns<R>(
  columns: readonly DatabaseColumn<R>[]
): DatabaseColumn<R>[] {
  return columns.map((column) => ({
    ...column,
    sortable: false,
    filter: undefined,
    group: undefined,
    locked: column.title ? column.locked : true,
  }))
}

/**
 * The saved widths, wrap, frozen column and calculations of one report
 * table (in this browser or on the server, under `storageKey`), held to the
 * fixed shape.
 */
export function useFixedShapeViews(
  storageKey: string,
  label: string,
  frozen: string | null = null
): DatabaseViews {
  const defaults = useMemo(
    () => [makeView({ id: "all", name: label, layout: "table", frozen })],
    [label, frozen]
  )
  const views = useDatabaseViews(storageKey, defaults)
  return useMemo(() => fixedShapeViews(views), [views])
}
