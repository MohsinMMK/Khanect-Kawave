/// Qatar-facing time helpers. Policy requires Asia/Qatar at input and
/// display boundaries with UTC instants at persistence boundaries.
/// Asia/Qatar is fixed at UTC+03:00 with no daylight saving, so a
/// `datetime-local` wall time entered as Qatar time converts by applying
/// that offset explicitly instead of the browser's local timezone.
export const QATAR_OFFSET = "+03:00"
export const QATAR_ZONE = "Asia/Qatar"

const SHORT_DAY = { day: "numeric", month: "short", year: "numeric" } as const

export function qatarWallToUtc(wall: string): string {
  const value = wall.trim()
  if (value === "") {
    throw new Error("expiry is required")
  }
  const normalized = value.length === 16 ? `${value}:00` : value
  const instant = new Date(`${normalized}${QATAR_OFFSET}`)
  if (Number.isNaN(instant.getTime())) {
    throw new Error("expiry must be a valid date and time")
  }
  return instant.toISOString()
}

/**
 * The Qatar wall time of an instant as a `datetime-local` value
 * (`YYYY-MM-DDTHH:mm`), independent of the browser's timezone. The inverse
 * of `qatarWallToUtc`.
 */
export function utcToQatarWall(instant: Date): string {
  const shifted = new Date(instant.getTime() + 3 * 3_600_000)
  return shifted.toISOString().slice(0, 16)
}

/** Today's Qatar calendar date (or `now`'s) as `YYYY-MM-DD`. */
export function qatarToday(now: Date = new Date()): string {
  return utcToQatarWall(now).slice(0, 10)
}

/**
 * How dates and times read on this device (Settings › Profile ›
 * Preferences). Display only: stored dates, Qatar time and every business
 * date rule stay the same.
 */
export type DateFormat = "medium" | "dmy" | "iso"
export type ClockFormat = "24h" | "12h"
export type DateDisplay = { dateFormat: DateFormat; clock: ClockFormat }

export const DEFAULT_DATE_DISPLAY: DateDisplay = {
  dateFormat: "medium",
  clock: "24h",
}

let dateDisplay: DateDisplay = DEFAULT_DATE_DISPLAY

/** Set by the appearance provider whenever the preferences change. */
export function setDateDisplay(next: DateDisplay): void {
  dateDisplay = next
}

const formatters = new Map<string, Intl.DateTimeFormat>()

/**
 * One shared en-GB formatter per option set. Building an Intl.DateTimeFormat
 * costs far more than formatting with one, and a register formats many dates
 * per render.
 */
function dateTimeFormat(
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const key = JSON.stringify(options)
  let format = formatters.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat("en-GB", options)
    formatters.set(key, format)
  }
  return format
}

/** A day already in `timeZone` as "14 Oct 2026", "14/10/2026" or "2026-10-14". */
function formatDayIn(date: Date, timeZone: string): string {
  if (dateDisplay.dateFormat === "medium") {
    return dateTimeFormat({ timeZone, ...SHORT_DAY }).format(date)
  }
  const parts = dateTimeFormat({
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? ""
  return dateDisplay.dateFormat === "iso"
    ? `${part("year")}-${part("month")}-${part("day")}`
    : `${part("day")}/${part("month")}/${part("year")}`
}

/** A Qatar time of day as "14:05" or "2:05 pm". */
export function formatQatarTime(instant: Date): string {
  return dateTimeFormat({
    timeZone: QATAR_ZONE,
    hour: dateDisplay.clock === "12h" ? "numeric" : "2-digit",
    minute: "2-digit",
    hour12: dateDisplay.clock === "12h",
  }).format(instant)
}

const isInstant = (value: string | null | undefined): value is string =>
  Boolean(value) && Number.isFinite(Date.parse(value!))

/** The Qatar calendar day of an instant as `YYYY-MM-DD`; null when it is not one. */
export function qatarDay(instant: string | null | undefined): string | null {
  return isInstant(instant) ? qatarToday(new Date(instant)) : null
}

/** An instant as Qatar day and time, such as "14 Oct 2026, 14:05". */
export function formatQatar(
  instant: string | null | undefined,
  fallback = "—"
): string {
  if (!isInstant(instant)) return fallback
  const date = new Date(instant)
  return `${formatDayIn(date, QATAR_ZONE)}, ${formatQatarTime(date)}`
}

/** The Qatar calendar day of an instant, such as "14 Oct 2026". */
export function formatQatarDay<F extends string | null = string>(
  instant: string | null | undefined,
  fallback: F = "—" as F
): string | F {
  if (!isInstant(instant)) return fallback
  return formatDayIn(new Date(instant), QATAR_ZONE)
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * A `YYYY-MM-DD` business date such as "14 Oct 2026", without timezone
 * shifts; `fallback` when absent or malformed.
 */
export function formatBusinessDate(
  value: string | null | undefined,
  fallback = "—"
): string {
  const match = value ? DATE_ONLY.exec(value) : null
  if (!match) return fallback
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  )
  if (Number.isNaN(date.getTime())) return fallback
  return formatDayIn(date, "UTC")
}
