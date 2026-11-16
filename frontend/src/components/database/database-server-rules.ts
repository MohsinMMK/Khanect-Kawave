import { compileRules, splitRules } from "@/components/database/database-engine"
import {
  viewRules,
  viewSorts,
  type DatabaseColumn,
  type DatabaseRule,
  type DatabaseSort,
  type DatabaseView,
} from "@/components/database/database-model"
import { addDays, dayOf, figureOf } from "@/components/database/database-types"
import { shopToday } from "@/lib/shop-time"

/*
 * Helpers for server-paged registers (invoices, quotes, payments,
 * expenses, the Console's lists): which of a view's typed rules the server
 * applies (`serverFilter` columns), a date rule as the `date_from` and
 * `date_to` a list endpoint takes, and the exact test of those rules on
 * the rows the server sent. The server only narrows by what its query can
 * say (a date range, a set of states), so every server rule is tested
 * again on its rows: what the query cannot say (Is empty, an Or rule)
 * still holds.
 */

/**
 * The view's working rules the server applies: on `serverFilter` columns,
 * accepted by the source's `takes` when it has one (`splitRules`).
 */
export function serverRules<R>(
  view: DatabaseView,
  columns: readonly DatabaseColumn<R>[],
  takes?: (rule: DatabaseRule) => boolean
): DatabaseRule[] {
  return splitRules(viewRules(view), columns, takes).server
}

/** The server rules on one column that every shown row must pass. */
export function columnServerRules(
  rules: readonly DatabaseRule[],
  column: string
): DatabaseRule[] {
  // An Or rule may fail on a row that another Or rule lets through.
  return rules.filter((rule) => rule.column === column && !rule.or)
}

/** The view's first sort key, which a paged register's server applies. */
export function firstSort(view: DatabaseView): DatabaseSort | null {
  return viewSorts(view)[0] ?? null
}

/** A shop-day range; either end may be open. */
export type DayRange = { from?: string; to?: string }

/**
 * The days a column's date rules leave: Is, before, after, on or before,
 * on or after and the past or next days narrow it; Is empty and Is not
 * empty leave it open (tested on the rows). Several rules intersect.
 */
export function dayRangeOfRules(
  rules: readonly DatabaseRule[],
  today: string = shopToday()
): DayRange {
  let from: string | undefined
  let to: string | undefined
  const after = (day: string) => {
    if (!from || day > from) from = day
  }
  const before = (day: string) => {
    if (!to || day < to) to = day
  }
  for (const rule of rules) {
    if (rule.op === "past_days" || rule.op === "next_days") {
      const days = Math.max(0, Math.floor(figureOf(rule.value ?? null) ?? 0))
      if (rule.op === "past_days") {
        after(addDays(today, -days))
        before(today)
      } else {
        after(today)
        before(addDays(today, days))
      }
      continue
    }
    const day = typeof rule.value === "string" ? dayOf(rule.value) : null
    if (!day) continue
    switch (rule.op) {
      case "is":
        after(day)
        before(day)
        break
      case "before":
        before(addDays(day, -1))
        break
      case "after":
        after(addDays(day, 1))
        break
      case "on_or_before":
        before(day)
        break
      case "on_or_after":
        after(day)
        break
    }
  }
  return { from, to }
}

/** Two ranges together: the later start and the earlier end. */
export function intersectRanges(a: DayRange, b: DayRange): DayRange {
  const from =
    a.from && b.from ? (a.from > b.from ? a.from : b.from) : (a.from ?? b.from)
  const to = a.to && b.to ? (a.to < b.to ? a.to : b.to) : (a.to ?? b.to)
  return { from, to }
}

/**
 * The option values a column's "Is any of" rules allow, intersected; null
 * when no such rule narrows it. Other operators are tested on the rows.
 */
export function anyOfValues(rules: readonly DatabaseRule[]): string[] | null {
  let allowed: string[] | null = null
  for (const rule of rules) {
    if (rule.op !== "any_of" || !Array.isArray(rule.value)) continue
    const values = rule.value as readonly string[]
    allowed = allowed
      ? allowed.filter((value) => values.includes(value))
      : [...values]
  }
  return allowed
}

type CompiledServerRules = {
  columns: unknown
  takes: ((rule: DatabaseRule) => boolean) | undefined
  today: string
  test: ((row: never) => boolean) | null
}

/** One compiled test per view, so a page of rows does not redo the rules. */
const compiledServerRules = new WeakMap<DatabaseView, CompiledServerRules>()

/**
 * Whether a row the server sent passes the view's server rules exactly:
 * a `rowInView` for a paged register, so what the query could not say
 * still narrows the rows. The rules are worked out once per view, columns
 * and shop day, not once per row.
 */
export function passesServerRules<R>(
  row: R,
  view: DatabaseView,
  columns: readonly DatabaseColumn<R>[],
  takes?: (rule: DatabaseRule) => boolean
): boolean {
  const today = shopToday()
  let compiled = compiledServerRules.get(view)
  if (
    !compiled ||
    compiled.columns !== columns ||
    compiled.takes !== takes ||
    compiled.today !== today
  ) {
    const rules = serverRules(view, columns, takes)
    compiled = {
      columns,
      takes,
      today,
      test: rules.length ? compileRules(rules, columns, today) : null,
    }
    compiledServerRules.set(view, compiled)
  }
  const test = compiled.test as ((row: R) => boolean) | null
  return test ? test(row) : true
}
