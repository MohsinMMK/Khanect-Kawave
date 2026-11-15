import {
  columnType,
  viewRules,
  viewSorts,
  type DatabaseColumn,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseRule,
  type DatabaseSort,
  type DatabaseValue,
  type DatabaseView,
} from "./database-model"
import {
  DATABASE_TYPES,
  isChecked,
  optionFor,
  ruleToday,
  ruleValueComplete,
  typeOperator,
  valueText,
  type DatabaseOperator,
} from "./database-types"

/*
 * The one client view engine: a register's loaded rows narrowed by the
 * view's filter rules and the search, then ordered by its sort keys, the
 * same way on every page. Columns say what they hold (`type`), so a page
 * describes its columns instead of writing its own filter and sort.
 */

/** What a page adds to the engine. */
export type DatabaseViewOptions<R> = {
  /** The settled search text; "" or unset searches nothing. */
  search?: string
  /**
   * The text the search reads in a row; by default every column's value
   * as text (`columnText`).
   */
  searchText?: (row: R) => string
  /**
   * The page's own test of a row against the view, for what rules do not
   * hold yet (the toolbar's older `filters` chips, a scope).
   */
  match?: (row: R, view: DatabaseView) => boolean
  /** The shop's today, `YYYY-MM-DD`; `shopToday()` by default (tests). */
  today?: string
  /** Leaves the filter rules out (a server applied them). */
  skipRules?: boolean
  /** Leaves the sort out (the server sorted the rows). */
  skipSort?: boolean
}

/** The value rules and search read: `filterValue`, else `value`. */
export function ruleValueOf<R>(
  column: DatabaseColumn<R>,
  row: R
): DatabaseValue {
  return column.filterValue ? column.filterValue(row) : column.value(row)
}

/** A column's value in a row as plain text, as its type reads it. */
export function columnText<R>(column: DatabaseColumn<R>, row: R): string {
  const spec = DATABASE_TYPES[columnType(column)]
  const value = ruleValueOf(column, row)
  return spec.blank(value) ? "" : spec.display(value, column.options)
}

/** The operators a column's rules offer; none for `noRules` and the title-less. */
export function columnOperators<R>(
  column: DatabaseColumn<R>
): readonly DatabaseOperator[] {
  return column.noRules ? [] : DATABASE_TYPES[columnType(column)].operators
}

/**
 * The columns the rule editor offers, in the page's order: those that state
 * their `type` (and are not `noRules`). A column without a type still
 * filters through a saved rule, as text, but is not offered, so a page
 * opts in column by column.
 */
export function ruleColumns<R>(
  columns: readonly DatabaseColumn<R>[]
): DatabaseColumn<R>[] {
  return columns.filter((column) => Boolean(column.type) && !column.noRules)
}

/** The columns a sort key can name: those marked `sortable`. */
export function sortColumns<R>(
  columns: readonly DatabaseColumn<R>[]
): DatabaseColumn<R>[] {
  return columns.filter((column) => column.sortable)
}

/** A column lookup by id, built once per call instead of a find per rule. */
function columnsById<R>(
  columns: readonly DatabaseColumn<R>[]
): Map<string, DatabaseColumn<R>> {
  return new Map(columns.map((column) => [column.id, column]))
}

type ActiveRule<R> = { column: DatabaseColumn<R>; operator: DatabaseOperator }

function activeIn<R>(
  rule: DatabaseRule,
  byId: ReadonlyMap<string, DatabaseColumn<R>>
): ActiveRule<R> | null {
  const column = byId.get(rule.column)
  if (!column || column.noRules) return null
  const operator = typeOperator(columnType(column), rule.op)
  if (!operator || !ruleValueComplete(operator, rule.value)) return null
  return { column, operator }
}

/**
 * A rule's column and operator when both still exist and the rule has its
 * value; null for a rule that filters nothing (a removed property, an
 * operator its type no longer has, a value not given yet).
 */
export function activeRule<R>(
  rule: DatabaseRule,
  columns: readonly DatabaseColumn<R>[]
): ActiveRule<R> | null {
  return activeIn(rule, columnsById(columns))
}

/** The rules that filter: complete, on columns that exist. */
export function activeRules<R>(
  rules: readonly DatabaseRule[],
  columns: readonly DatabaseColumn<R>[]
): DatabaseRule[] {
  const byId = columnsById(columns)
  return rules.filter((rule) => activeIn(rule, byId) !== null)
}

/** Whether one row passes one rule; an inactive rule passes every row. */
export function rowPassesRule<R>(
  row: R,
  rule: DatabaseRule,
  columns: readonly DatabaseColumn<R>[],
  today: string
): boolean {
  return compileRules([rule], columns, today)(row)
}

/**
 * The view's rules as one test of a row, worked out once: each rule's
 * column, operator and type found up front, so a row costs only the
 * tests. Every rule without `or` must pass, and at least one of the `or`
 * rules when the view has any that filter.
 */
export function compileRules<R>(
  rules: readonly DatabaseRule[],
  columns: readonly DatabaseColumn<R>[],
  today: string
): (row: R) => boolean {
  const byId = columnsById(columns)
  type Test = (row: R) => boolean
  const all: Test[] = []
  const any: Test[] = []
  for (const rule of rules) {
    const found = activeIn(rule, byId)
    if (!found) continue
    const { column, operator } = found
    const spec = DATABASE_TYPES[columnType(column)]
    const context = { today, options: column.options }
    const test: Test = (row) =>
      spec.test(operator.id, ruleValueOf(column, row), rule.value, context)
    ;(rule.or ? any : all).push(test)
  }
  return (row) =>
    all.every((test) => test(row)) &&
    (any.length === 0 || any.some((test) => test(row)))
}

/**
 * Whether a row passes the rules: every rule without `or`, and at least
 * one of the `or` rules when the view has any that filter. For many rows,
 * `compileRules` once instead.
 */
export function rowPassesRules<R>(
  row: R,
  rules: readonly DatabaseRule[],
  columns: readonly DatabaseColumn<R>[],
  today: string
): boolean {
  return compileRules(rules, columns, today)(row)
}

/** The rows that pass the rules, in their order. */
export function applyViewRules<R>(
  rows: readonly R[],
  columns: readonly DatabaseColumn<R>[],
  rules: readonly DatabaseRule[],
  today?: string
): R[] {
  if (!activeRules(rules, columns).length) return [...rows]
  return rows.filter(compileRules(rules, columns, ruleToday(today)))
}

/**
 * The rows the search finds: every word of it in the row's text, case
 * blind, so "red 128" finds "iPhone 15 Red 128GB".
 */
export function searchViewRows<R>(
  rows: readonly R[],
  columns: readonly DatabaseColumn<R>[],
  search: string,
  searchText?: (row: R) => string
): R[] {
  const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return [...rows]
  const textOf =
    searchText ??
    ((row: R) => columns.map((column) => columnText(column, row)).join(" "))
  return rows.filter((row) => {
    const text = textOf(row).toLocaleLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/**
 * The rows in the sort keys' order: the first key, then each next one
 * among ties, blanks last for every key and in both directions. Stable,
 * so rows the keys cannot tell apart keep their loaded order. Keys naming
 * no column are skipped. A column's own `compare` orders only values that
 * are not blank, ascending; the engine turns it round for a descending key.
 */
export function sortViewRows<R>(
  rows: readonly R[],
  columns: readonly DatabaseColumn<R>[],
  sorts: readonly DatabaseSort[]
): R[] {
  const byId = columnsById(columns)
  const keys = sorts.flatMap((sort) => {
    const column = byId.get(sort.column)
    if (!column) return []
    const spec = DATABASE_TYPES[columnType(column)]
    return [{ column, spec, sign: sort.dir === "asc" ? 1 : -1 }]
  })
  if (!keys.length) return [...rows]
  // Each key read once per row (value, blank, sort key), not per comparison.
  const entries = rows.map((row, index) => ({
    row,
    index,
    keys: keys.map(({ column, spec }) => {
      const value = column.value(row)
      const blank = column.blank ? column.blank(row) : spec.blank(value)
      const key =
        blank || column.compare || !spec.sortKey ? null : spec.sortKey(value)
      return { value, blank, key }
    }),
  }))
  entries.sort((a, b) => {
    for (const [place, { column, spec, sign }] of keys.entries()) {
      const left = a.keys[place]
      const right = b.keys[place]
      if (left.blank || right.blank) {
        if (left.blank !== right.blank) return left.blank ? 1 : -1
        continue
      }
      const order = column.compare
        ? column.compare(a.row, b.row)
        : left.key !== null && right.key !== null
          ? left.key < right.key
            ? -1
            : left.key > right.key
              ? 1
              : 0
          : spec.compare(left.value, right.value, column.options)
      if (order) return sign * order
    }
    return a.index - b.index
  })
  return entries.map((entry) => entry.row)
}

/**
 * A register's rows as the view shows them: the page's own `match`, the
 * filter rules (AND, plus one OR group), the search, then the sort keys.
 * The view's dragged row order (`viewRows`) and grouping stay the
 * register's: grouping splits these rows in this order.
 */
export function clientViewRows<R>(
  rows: readonly R[],
  columns: readonly DatabaseColumn<R>[],
  view: DatabaseView,
  options: DatabaseViewOptions<R> = {}
): R[] {
  const match = options.match
  let shown: R[] = match ? rows.filter((row) => match(row, view)) : [...rows]
  if (!options.skipRules)
    shown = applyViewRules(shown, columns, viewRules(view), options.today)
  if (options.search)
    shown = searchViewRows(shown, columns, options.search, options.searchText)
  if (!options.skipSort) shown = sortViewRows(shown, columns, viewSorts(view))
  return shown
}

/**
 * A view's working rules split by where they apply on a server-paged
 * register: on the server (`serverFilter` columns, which the page's
 * `queryOf` reads from `view.rules`, and that the source's `takes`
 * accepts) or only on the loaded rows. The Or group is one unit: it goes
 * to the server only when the server can take every rule in it, else the
 * whole group stays on the loaded rows.
 */
export function splitRules<R>(
  rules: readonly DatabaseRule[],
  columns: readonly DatabaseColumn<R>[],
  takes?: (rule: DatabaseRule) => boolean
): { server: DatabaseRule[]; client: DatabaseRule[] } {
  const byId = columnsById(columns)
  const served = (rule: DatabaseRule) =>
    Boolean(byId.get(rule.column)?.serverFilter) && (takes?.(rule) ?? true)
  const live = rules.filter((rule) => activeIn(rule, byId) !== null)
  const orGroup = live.filter((rule) => rule.or)
  const orServed = orGroup.length > 0 && orGroup.every(served)
  const server: DatabaseRule[] = []
  const client: DatabaseRule[] = []
  for (const rule of live) {
    const toServer = rule.or ? orServed : served(rule)
    ;(toServer ? server : client).push(rule)
  }
  return { server, client }
}

/**
 * The sort keys a server-paged register orders only its loaded rows by.
 * The server sorts by the first key (`queryOf` reads `view.sort`), so
 * these are the tie-breakers on columns without `serverFilter`; or every
 * key when the first one's column says the server cannot order by it
 * (`serverSort: false`).
 */
export function clientSortKeys<R>(
  view: DatabaseView,
  columns: readonly DatabaseColumn<R>[]
): DatabaseSort[] {
  const byId = columnsById(columns)
  const sorts = viewSorts(view)
  const first = sorts[0]
  if (first && byId.get(first.column)?.serverSort === false) return sorts
  return sorts.slice(1).filter((sort) => !byId.get(sort.column)?.serverFilter)
}

/** A rule as words for its chip: "Price ≥ QAR 100.00", "Tags: any of 2". */
export function ruleSummary<R>(
  rule: DatabaseRule,
  column: DatabaseColumn<R> | undefined,
  columnLabel: string = column?.label ?? rule.column
): string {
  if (!column) return `${columnLabel}: removed`
  const type = columnType(column)
  const operator = typeOperator(type, rule.op)
  if (!operator) return columnLabel
  const value = rule.value
  if (operator.input === "none")
    return `${columnLabel} ${operator.label.toLowerCase()}`
  if (!ruleValueComplete(operator, value))
    return `${columnLabel} ${operator.label.toLowerCase()}…`
  const spec = DATABASE_TYPES[type]
  let shown: string
  if (operator.input === "days") {
    const days = Number(value)
    shown = `${days} ${days === 1 ? "day" : "days"}`
  } else if (operator.input === "options") {
    const list = Array.isArray(value) ? value : [String(value)]
    shown = list
      .map((item) => optionFor(item, column.options)?.label ?? item)
      .join(", ")
  } else {
    shown =
      spec.display(value ?? null, column.options) || valueText(value ?? null)
  }
  const words = /^[=≠<>≤≥]$/.test(operator.label)
    ? operator.label
    : operator.label.toLowerCase()
  return `${columnLabel} ${words} ${shown}`
}

/**
 * The choices a rule on a column offers: the column's options, or else
 * the distinct values in the loaded rows (a relation's linked records, a
 * select without declared options), in text order.
 */
export function ruleChoices<R>(
  column: DatabaseColumn<R>,
  rows: readonly R[] = []
): DatabaseOption[] {
  if (column.options?.length) return [...column.options]
  const seen = new Set<string>()
  for (const row of rows) {
    const value = ruleValueOf(column, row)
    const items = Array.isArray(value)
      ? value
      : [valueText(value as string | number | null)]
    for (const item of items) if (item.trim()) seen.add(item)
  }
  return [...seen]
    .sort((a, b) => a.localeCompare(b))
    .map((value) => ({ value, label: value }))
}

/**
 * A grouping from a select, status or checkbox column, for a page that
 * groups by a typed column without writing its own `DatabaseGroup`.
 * Undefined for other types or a select without options.
 */
export function columnGroup<R>(
  column: DatabaseColumn<R>
): DatabaseGroup<R> | undefined {
  const type = columnType(column)
  if (type === "checkbox") {
    return {
      id: column.id,
      label: column.label,
      icon: column.icon,
      options: [
        { value: "yes", label: "Checked" },
        { value: "", label: "Unchecked" },
      ],
      of: (row) => (isChecked(column.value(row)) ? "yes" : ""),
      locked: "The board follows the checkbox.",
    }
  }
  if ((type !== "select" && type !== "status") || !column.options?.length)
    return undefined
  const options = column.options
  return {
    id: column.id,
    label: column.label,
    icon: column.icon,
    options: [
      ...options,
      { value: "", label: `No ${column.label.toLowerCase()}` },
    ],
    of: (row) => {
      return optionFor(valueText(column.value(row)), options)?.value ?? ""
    },
    locked: `The board follows ${column.label.toLowerCase()}.`,
  }
}
