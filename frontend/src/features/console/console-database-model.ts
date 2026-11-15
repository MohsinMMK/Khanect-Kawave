import type {
  DatabaseFilter,
  DatabaseOption,
  DatabaseView,
} from "@/components/database/database-model"
import { databaseTone } from "@/components/database/database-status"
import type { StatusTone } from "@/lib/status-tones"

/*
 * The Console's lists on the shared database (DESIGN.md "Database views"):
 * every Console list is read in full (or a page at a time, for the Activity
 * log), so a view's filters, rules, sort and the search apply in the
 * browser to the rows already loaded. Pages describe their typed columns
 * and their toolbar filters; the shared engine (`clientViewRows`) searches,
 * applies the rules and sorts, and this file says which rows a view's
 * toolbar filters keep.
 */

/** A filter plus the rule that decides which rows its chosen values keep. */
export type ConsoleFilter<R> = DatabaseFilter & {
  /** Does the row match any of the chosen values. */
  matches: (row: R, chosen: readonly string[]) => boolean
}

/**
 * Whether a row passes every toolbar filter a view has chosen: the
 * register's `match`, before the engine's rules, search and sort.
 */
export function consoleFiltersMatch<R>(
  filters: readonly ConsoleFilter<R>[]
): (row: R, view: DatabaseView) => boolean {
  return (row, view) =>
    filters.every((filter) => {
      const chosen = view.filters[filter.id]
      return !chosen?.length || filter.matches(row, chosen)
    })
}

/**
 * Orders two rows by an instant the server always sends (an ISO time): a
 * date column sorts by the shop day, this keeps the times of one day in
 * order too. Only for times every row has; a time that may be missing
 * keeps the date's own order, which puts blanks last.
 */
export function byInstant<R>(
  instant: (row: R) => string
): (a: R, b: R) => number {
  return (a, b) => (Date.parse(instant(a)) || 0) - (Date.parse(instant(b)) || 0)
}

/** One status as a chip's option: its words and its tone. */
export function toneOption<S extends string>(
  value: S,
  label: (value: S) => string,
  tones: Record<S, StatusTone>
): DatabaseOption {
  return { value, label: label(value), tone: databaseTone(tones[value]) }
}

/** Statuses as a Status column's, filter's or board's options, in order. */
export function toneOptions<S extends string>(
  values: readonly S[],
  label: (value: S) => string,
  tones: Record<S, StatusTone>
): DatabaseOption[] {
  return values.map((value) => toneOption(value, label, tones))
}

/** Rows shown at first, and added by each Load more. */
export const CONSOLE_PAGE_ROWS = 50
