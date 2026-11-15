import { ruleSummary } from "./database-engine"
import {
  columnHidden,
  columnLabel,
  columnType,
  fixedShape,
  viewSorts,
  type DatabaseColumn,
  type DatabaseRule,
} from "./database-model"
import { ruleValueComplete, typeOperator } from "./database-types"
import type { DatabaseViews } from "./use-database-views"

/*
 * What the database bar shows about the rules and settings in use: each
 * choice's words and a view's changes since the page set it up.
 */

/** A rule's words in the bar, such as "Balance is more than 100". */
export function ruleWords<R>(
  views: DatabaseViews,
  rule: DatabaseRule,
  columns: readonly DatabaseColumn<R>[]
) {
  const column = columns.find((item) => item.id === rule.column)
  const label = column ? columnLabel(column, views.active) : rule.column
  const operator = column
    ? typeOperator(columnType(column), rule.op)
    : undefined
  return {
    column,
    label,
    summary: `${rule.or ? "Or " : ""}${ruleSummary(rule, column, label)}`,
    complete: Boolean(operator && ruleValueComplete(operator, rule.value)),
  }
}

/** The sort keys' words in the bar, such as "Name +1". */
export function sortWords<R>(
  views: DatabaseViews,
  columns: readonly DatabaseColumn<R>[]
) {
  const sorts = viewSorts(views.active)
  const first = sorts[0]
  if (!first) return null
  const column = columns.find((item) => item.id === first.column)
  const name = column ? columnLabel(column, views.active) : "Removed property"
  return {
    first,
    name,
    summary: `${name} ${first.dir === "asc" ? "ascending" : "descending"}${
      sorts.length > 1 ? ` +${sorts.length - 1}` : ""
    }`,
  }
}

/**
 * What the open view changed from how the page set it up: shown as a dot
 * on View settings and named in its tooltip.
 */
export function viewChanges<R>(
  views: DatabaseViews,
  columns: readonly DatabaseColumn<R>[],
  nesting: boolean
): string[] {
  const view = views.active
  if (fixedShape(view)) return []
  const start = views.starting
  const startHidden = new Set(start?.hidden ?? [])
  const changes: string[] = []
  const hidden = columns.filter(
    (column) => columnHidden(column, view) !== startHidden.has(column.id)
  ).length
  if (hidden) {
    changes.push(
      hidden === 1
        ? "1 property shown or hidden"
        : `${hidden} properties shown or hidden`
    )
  }
  if (view.layout !== "board" && view.group !== (start?.group ?? null)) {
    changes.push(view.group ? "grouped" : "not grouped")
  }
  if (
    nesting &&
    view.layout === "table" &&
    (view.subItems !== false) !== (start?.subItems !== false)
  ) {
    changes.push(view.subItems === false ? "sub-items off" : "sub-items on")
  }
  return changes
}
