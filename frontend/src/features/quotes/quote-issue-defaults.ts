import { utcToQatarWall } from "@/lib/qatar"

const DAY_MS = 86_400_000

/** Fallback when Invoices & quotes has no quote validity: seven days from now. */
export const FALLBACK_VALIDITY_DAYS = 7

/**
 * Prefilled Valid until (Qatar wall time, `datetime-local`) for a new issue.
 * With the business's quote validity it is the end of the Qatar day that many
 * days after today; without one it keeps the earlier default of exactly seven
 * days from now. Qatar has no daylight saving, so adding whole days is exact.
 */
export function defaultQuoteValidUntil(
  validityDays: number | null | undefined,
  now: number = Date.now()
): string {
  if (!validityDays)
    return utcToQatarWall(new Date(now + FALLBACK_VALIDITY_DAYS * DAY_MS))
  const qatarDate = utcToQatarWall(new Date(now + validityDays * DAY_MS)).slice(
    0,
    10
  )
  return `${qatarDate}T23:59`
}
