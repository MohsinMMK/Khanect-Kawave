import { utcToShopWall } from "@/lib/shop-time"

/** Fallback when Invoices & quotes has no quote validity: seven days from now. */
const FALLBACK_VALIDITY_DAYS = 7

/** A `YYYY-MM-DD` calendar date moved by whole days, with no clock involved. */
function addCalendarDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10)
}

/**
 * Prefilled Valid until (shop wall time, `datetime-local`) for a new issue.
 * With the business's quote validity it is the end of the shop day that many
 * days after today; without one it is the same shop time seven days on. Days
 * are added to the shop calendar date, not as 24-hour spans, so a daylight
 * saving change in between never moves the day.
 */
export function defaultQuoteValidUntil(
  validityDays: number | null | undefined,
  now: number = Date.now()
): string {
  const wall = utcToShopWall(new Date(now))
  const today = wall.slice(0, 10)
  if (!validityDays) {
    return `${addCalendarDays(today, FALLBACK_VALIDITY_DAYS)}${wall.slice(10)}`
  }
  return `${addCalendarDays(today, validityDays)}T23:59`
}
