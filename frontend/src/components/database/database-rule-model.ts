import { columnOperators } from "./database-engine"
import {
  sortsPatch,
  viewRules,
  viewSorts,
  type DatabaseColumn,
  type DatabaseRule,
  type DatabaseSort,
  type SortDirection,
} from "./database-model"
import type { DatabaseViews } from "./use-database-views"

/*
 * Rule and sort edits on a view, shared by the rule editor, the column
 * menu and the toolbar.
 */

/** A new rule's id, unique within its view. */
export function newRuleId(): string {
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

/** A new rule on a column with its type's first operator and no value. */
export function newRule<R>(column: DatabaseColumn<R>): DatabaseRule {
  const first = columnOperators(column)[0]
  return { id: newRuleId(), column: column.id, op: first?.id ?? "" }
}

/** The view's rules with one added or replaced (by id). */
export function withRule(
  rules: readonly DatabaseRule[],
  rule: DatabaseRule
): DatabaseRule[] {
  return rules.some((other) => other.id === rule.id)
    ? rules.map((other) => (other.id === rule.id ? rule : other))
    : [...rules, rule]
}

/** Saves one rule into the open view. */
export function saveRule(views: DatabaseViews, rule: DatabaseRule) {
  views.update({ rules: withRule(viewRules(views.active), rule) })
}

/** Removes one rule from the open view. */
export function removeRule(views: DatabaseViews, id: string) {
  views.update({
    rules: viewRules(views.active).filter((rule) => rule.id !== id),
  })
}

/**
 * Sorts the open view by a column first, keeping the other keys after it
 * as tie-breakers (the header menu's Sort ascending and descending).
 */
export function sortFirst(
  views: DatabaseViews,
  column: string,
  dir: SortDirection
) {
  const rest = viewSorts(views.active).filter((sort) => sort.column !== column)
  views.update(sortsPatch([{ column, dir }, ...rest]))
}

/** Saves the open view's sort keys in order. */
export function saveSorts(
  views: DatabaseViews,
  sorts: readonly DatabaseSort[]
) {
  views.update(sortsPatch(sorts))
}
