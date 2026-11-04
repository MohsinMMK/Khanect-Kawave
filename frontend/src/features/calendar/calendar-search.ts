import type { KloqView } from "@/components/kloq"
import { optionalSearchDate } from "@/lib/route-search"

/**
 * `/calendar`'s address: `date` and `view` keep the place, and `day` with
 * `activity` (a kind, or `all`) open that day's list. Each stays out until
 * set, so kloq's own default view and phone collapse still apply.
 */
export type CalendarSearch = {
  date?: string
  view?: KloqView
  day?: string
  activity?: string
}

/** Every kind on the day's list. */
export const ALL_ACTIVITY = "all"

const NAMED_VIEWS: readonly unknown[] = [
  "day",
  "week",
  "month",
  "year",
  "agenda",
  "timeline",
]
/** kloq's n-day view (`MIN_N_DAY_VIEW`, `MAX_N_DAY_VIEW`). */
const MIN_DAYS = 2
const MAX_DAYS = 14
/** A kind this screen may not know yet still opens; the server filters it. */
const ACTIVITY_PATTERN = /^[a-z_]{1,40}$/

function searchView(value: unknown): KloqView | undefined {
  if (NAMED_VIEWS.includes(value)) return value as KloqView
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_DAYS &&
    value <= MAX_DAYS
    ? value
    : undefined
}

export function validateCalendarSearch(
  search: Record<string, unknown>
): CalendarSearch {
  const { activity } = search
  return {
    date: optionalSearchDate(search.date),
    view: searchView(search.view),
    day: optionalSearchDate(search.day),
    activity:
      typeof activity === "string" && ACTIVITY_PATTERN.test(activity)
        ? activity
        : undefined,
  }
}
