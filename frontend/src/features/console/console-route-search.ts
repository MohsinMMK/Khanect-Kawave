/**
 * The URL search contracts of the Console routes. Route validators ship with
 * the first page, so this stays apart from `console-api` and the screens.
 */
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

/** Every older tab; the register's saved views replace them. */
const CONSOLE_VIEWS = [
  "all",
  "waiting",
  "approved",
  "setup",
  "stalled",
  "declined",
  "suspended",
  "failed",
] as const
export type ConsoleView = (typeof CONSOLE_VIEWS)[number]

const CONSOLE_SORT_KEYS = ["created", "name", "active"] as const
export type ConsoleSortKey = (typeof CONSOLE_SORT_KEYS)[number]
export type ConsoleSort = `${ConsoleSortKey}_${"asc" | "desc"}`
const CONSOLE_SORTS: readonly ConsoleSort[] = CONSOLE_SORT_KEYS.flatMap(
  (key): ConsoleSort[] => [`${key}_asc`, `${key}_desc`]
)
/** Newest shops first, kept out of the URL. */
export const DEFAULT_CONSOLE_SORT: ConsoleSort = "created_desc"

/** Has anyone from the shop opened it yet. */
export const CONSOLE_ACTIVITIES = ["opened", "never"] as const
export type ConsoleActivity = (typeof CONSOLE_ACTIVITIES)[number]

export type ConsoleSearch = {
  /**
   * An older link's tab, or the sidebar's Shops (`all`): the register opens
   * the saved view that matches once and leaves it out of the URL.
   */
  view?: ConsoleView
  q?: string
  sort?: ConsoleSort
  activity?: ConsoleActivity
  /** Shows this shop in the record sheet. */
  shop?: string
}

export function validateConsoleSearch(
  search: Record<string, unknown>
): ConsoleSearch {
  const sort = optionalSearchChoice(search.sort, CONSOLE_SORTS)
  return {
    view: optionalSearchChoice(search.view, CONSOLE_VIEWS),
    q: optionalSearchText(search.q),
    sort: sort === DEFAULT_CONSOLE_SORT ? undefined : sort,
    activity: optionalSearchChoice(search.activity, CONSOLE_ACTIVITIES),
    shop: optionalSearchText(search.shop),
  }
}

/** The kinds of action the Activity log filters by. */
export const CONSOLE_ACTIVITY_KINDS = [
  "shops",
  "people",
  "plans",
  "console",
] as const
export type ConsoleActivityKind = (typeof CONSOLE_ACTIVITY_KINDS)[number]

/** Dates are YYYY-MM-DD in the operator's time zone, both included. */
export type ConsoleActivityFilter = {
  operator?: string
  shop?: string
  person?: string
  kind?: ConsoleActivityKind
  from?: string
  to?: string
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const ID_MAX_CHARS = 64

function idParam(value: unknown): string | undefined {
  return typeof value === "string" && value && value.length <= ID_MAX_CHARS
    ? value
    : undefined
}

function dateParam(value: unknown): string | undefined {
  return typeof value === "string" && DATE_ONLY.test(value) ? value : undefined
}

/** The Activity log's filters as the URL keeps them; anything else is dropped. */
export function validateActivitySearch(
  search: Record<string, unknown>
): ConsoleActivityFilter {
  return {
    operator: idParam(search.operator),
    shop: idParam(search.shop),
    person: idParam(search.person),
    kind: CONSOLE_ACTIVITY_KINDS.find((kind) => kind === search.kind),
    from: dateParam(search.from),
    to: dateParam(search.to),
  }
}
