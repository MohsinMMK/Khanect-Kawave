import type { KloqView } from "@/components/kloq"
import { optionalSearchDate } from "@/lib/route-search"

import type { AppDateKind } from "./calendar-api"

/**
 * Prefix that marks a read-only record date's event id. It lives here because
 * the address is read at start-up and the calendar is not.
 */
export const APP_DATE_ID_PREFIX = "app:"

/**
 * `/calendar`'s address: `date` and `view` keep the place, and `day` with
 * `activity` (a kind, or `all`) open that day's list. Each stays out until
 * set, so kloq's own default view and phone collapse still apply. `dates`
 * (a register's "Show on calendar", such as `invoice_due`) shows that kind of
 * record date alone among record dates and activity; staff events stay.
 */
export type CalendarSearch = {
  date?: string
  view?: KloqView
  day?: string
  activity?: string
  dates?: AppDateKind
}

const APP_DATE_KINDS: readonly unknown[] = [
  "invoice_due",
  "bill_due",
  "quote_expiry",
  "follow_up",
  "warranty_end",
  "lot_expiry",
] satisfies readonly AppDateKind[]

/**
 * Whether an event shows while `dates` picks one kind of record date: staff
 * events always do, record dates of that kind do, and every other record
 * date and activity chip waits until the person shows everything again.
 */
export function showsWithDates(
  eventId: string,
  dates: AppDateKind | undefined
): boolean {
  return (
    !dates ||
    !eventId.startsWith(APP_DATE_ID_PREFIX) ||
    eventId.startsWith(`${APP_DATE_ID_PREFIX}${dates}:`)
  )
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
  const { activity, dates } = search
  return {
    date: optionalSearchDate(search.date),
    view: searchView(search.view),
    day: optionalSearchDate(search.day),
    activity:
      typeof activity === "string" && ACTIVITY_PATTERN.test(activity)
        ? activity
        : undefined,
    dates: APP_DATE_KINDS.includes(dates) ? (dates as AppDateKind) : undefined,
  }
}
