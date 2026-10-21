import { formatQatar, qatarDay } from "./qatar"

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

/** Shop-local receipt timestamp shared by the purchase reader and full bill. */
export function formatQatarPostedOn(value: string | null): string {
  return formatQatar(value, "Date unavailable")
}

/**
 * Qatar calendar date of an RFC3339 instant, such as "21 October 2026".
 * A `YYYY-MM-DD` business date is shown as is.
 */
export function formatPostedOn(postedAt: string | null | undefined): string {
  const value = postedAt?.trim()
  if (!value) {
    return "—"
  }
  const day = DATE_ONLY.test(value) ? value : qatarDay(value)
  const match = day ? DATE_ONLY.exec(day) : null
  if (!match) {
    return "—"
  }
  const year = match[1]
  const month = MONTHS[Number(match[2]) - 1]
  const date = Number(match[3])
  if (!month || date < 1 || date > 31) {
    return "—"
  }
  return `${date} ${month} ${year}`
}
