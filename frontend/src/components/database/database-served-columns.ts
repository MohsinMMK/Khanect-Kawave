import { keepFirstByKey, servedColumnsKey } from "@/lib/utils"

import { serverRuleColumns } from "./database-custom-properties"
import type {
  DatabaseColumn,
  DatabaseRule,
  DatabaseView,
} from "./database-model"
import type { DatabaseColumnsOf } from "./use-database-register-page"

/** Whether the server applies one rule on a built-in column of a view. */
export type DatabaseServedRule<R> = (
  rule: DatabaseRule,
  column: DatabaseColumn<R>,
  view: DatabaseView
) => boolean

/**
 * Each view's columns from `serverRuleColumns`, the same array for the
 * same set of served columns, so the table keeps its column state and a
 * query reads stable columns. Make it once per set of columns (`useMemo`).
 */
export function servedColumnsByView<R>(
  columns: readonly DatabaseColumn<R>[],
  serves?: DatabaseServedRule<R>
): DatabaseColumnsOf<R> {
  return servedColumnsCache((view: DatabaseView) =>
    serverRuleColumns(
      columns,
      view,
      serves ? (rule, column) => serves(rule, column, view) : undefined
    )
  )
}

/**
 * Keeps per view the first of the columns `columnsOf` gives for each set
 * of served columns (a register that serves rules its own way, such as
 * the catalog's tree).
 */
export function servedColumnsCache<R, A extends unknown[]>(
  columnsOf: (...args: A) => readonly DatabaseColumn<R>[]
): (...args: A) => readonly DatabaseColumn<R>[] {
  const keep = keepFirstByKey<readonly DatabaseColumn<R>[]>(servedColumnsKey)
  return (...args) => keep(columnsOf(...args))
}
