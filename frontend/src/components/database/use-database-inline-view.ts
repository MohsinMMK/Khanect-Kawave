import { useMemo } from "react"

import { applyViewRules, sortViewRows } from "./database-engine"
import {
  makeView,
  viewColumns,
  viewRows,
  type DatabaseColumn,
  type DatabaseView,
} from "./database-model"
import { useDatabaseViews, type DatabaseViews } from "./use-database-views"

function isEmptyValue(value: unknown) {
  return (
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  )
}

/** Rows in the view's sort, empty values last, numbers by size. */
function browserSorted<R>(
  rows: readonly R[],
  columns: readonly DatabaseColumn<R>[],
  sort: DatabaseView["sort"]
): readonly R[] {
  const column = sort
    ? columns.find((candidate) => candidate.id === sort.column)
    : undefined
  if (!sort || !column?.sortable) return rows
  const sign = sort.dir === "asc" ? 1 : -1
  return [...rows].sort((left, right) => {
    const a = column.value(left)
    const b = column.value(right)
    const aEmpty = isEmptyValue(a)
    const bEmpty = isEmptyValue(b)
    if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1
    if (typeof a === "number" && typeof b === "number") return sign * (a - b)
    return (
      sign * String(a).localeCompare(String(b), undefined, { numeric: true })
    )
  })
}

/** An inline table's view: its saved views and the rows as it shows them. */
export type DatabaseInlineView<R> = {
  views: DatabaseViews
  /** The rows the header rules leave, in the view's order or sort. */
  shown: readonly R[]
  /** The view's columns: its names and order, hidden ones left out. */
  columns: DatabaseColumn<R>[]
}

/**
 * The view an inline table shows, for a screen that counts or downloads
 * what the table shows: pass the result to the table as `inlineView`.
 * Typed rules from the header menu narrow the rows; several sort keys (the
 * first plus tie-breakers) sort through the engine.
 */
export function useDatabaseInlineView<R>({
  label,
  storageKey,
  columns,
  rows,
  rowId,
  sortInBrowser = false,
  frozen,
}: {
  label: string
  storageKey: string
  columns: readonly DatabaseColumn<R>[]
  rows: readonly R[]
  rowId: (row: R) => string
  sortInBrowser?: boolean
  frozen?: string
}): DatabaseInlineView<R> {
  const defaults = useMemo(
    () => [
      makeView({
        id: "all",
        name: label,
        layout: "table",
        frozen: frozen ?? null,
      }),
    ],
    [label, frozen]
  )
  const views = useDatabaseViews(storageKey, defaults)
  const view = views.active
  const ruled = view.rules?.length
    ? applyViewRules(rows, columns, view.rules)
    : rows
  const shown = sortInBrowser
    ? view.sorts && view.sorts.length > 1
      ? sortViewRows(ruled, columns, view.sorts)
      : browserSorted(ruled, columns, view.sort)
    : viewRows(ruled, rowId, view)
  return { views, shown, columns: viewColumns(columns, view) }
}
