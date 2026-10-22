/// Shop-time helpers (`docs/policies.md`, Shop location). Dates and times
/// are entered and shown in the shop's IANA time zone (`shop-location.ts`,
/// Asia/Qatar for every existing shop); persisted instants stay UTC. A
/// `datetime-local` wall time converts through that zone's own offset at
/// that moment, never the browser's timezone. The module keeps its name and
/// the `qatar*` names as aliases so existing callers keep working.
import { shopTimeZone } from "./shop-location"

/** The default shop zone; read `shopTimeZone()` for the signed-in shop. */
export const QATAR_ZONE = "Asia/Qatar"

const SHORT_DAY = { day: "numeric", month: "short", year: "numeric" } as const
const WALL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/

/** The wall clock of `instant` in `timeZone` as milliseconds read as UTC. */
function wallMillis(instant: number, timeZone: string): number {
  const parts = dateTimeFormat({
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant))
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value ?? 0)
  return Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second")
  )
}

const DAY_MS = 86_400_000

/**
 * The UTC instant of a shop wall time (`YYYY-MM-DDTHH:mm[:ss]`), read the
 * way PostgreSQL's `AT TIME ZONE` reads it: a wall time a daylight-saving
 * change repeats takes the later instant, one it skips takes the offset from
 * before the change.
 */
export function shopWallToUtc(
  wall: string,
  timeZone: string = shopTimeZone()
): string {
  const value = wall.trim()
  if (value === "") {
    throw new Error("expiry is required")
  }
  const match = WALL_TIME.exec(value)
  const guess = match
    ? Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6] ?? 0)
      )
    : Number.NaN
  if (
    Number.isNaN(guess) ||
    new Date(guess).getUTCDate() !== Number(match?.[3]) ||
    Number(match?.[4]) > 23 ||
    Number(match?.[5]) > 59
  ) {
    throw new Error("expiry must be a valid date and time")
  }
  const offsetAt = (instant: number) => wallMillis(instant, timeZone) - instant
  const before = guess - offsetAt(guess - DAY_MS)
  const after = guess - offsetAt(guess + DAY_MS)
  const fits = (instant: number) => wallMillis(instant, timeZone) === guess
  const instant = fits(after)
    ? Math.max(after, fits(before) ? before : after)
    : before
  return new Date(instant).toISOString()
}

/**
 * The shop wall time of an instant as a `datetime-local` value
 * (`YYYY-MM-DDTHH:mm`), independent of the browser's timezone. The inverse
 * of `shopWallToUtc`.
 */
export function utcToShopWall(
  instant: Date,
  timeZone: string = shopTimeZone()
): string {
  return new Date(wallMillis(instant.getTime(), timeZone))
    .toISOString()
    .slice(0, 16)
}

/** Today's shop calendar date (or `now`'s) as `YYYY-MM-DD`. */
export function shopToday(now: Date = new Date()): string {
  return utcToShopWall(now).slice(0, 10)
}

export const qatarWallToUtc = (wall: string): string => shopWallToUtc(wall)
export const utcToQatarWall = (instant: Date): string => utcToShopWall(instant)
export const qatarToday = shopToday

/**
 * How dates and times read on this device (Settings › Profile ›
 * Preferences). Display only: stored dates, shop time and every business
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

/** A day in `timeZone` as the device's date format, such as "14 Oct 2026". */
export function formatDayInZone(instant: Date, timeZone: string): string {
  return formatDayIn(instant, timeZone)
}

/** A shop time of day as "14:05" or "2:05 pm". */
export function formatShopTime(instant: Date): string {
  return formatTimeInZone(instant, shopTimeZone())
}

/** A time of day in `timeZone` as the device's clock, such as "14:05". */
export function formatTimeInZone(instant: Date, timeZone: string): string {
  return dateTimeFormat({
    timeZone,
    hour: dateDisplay.clock === "12h" ? "numeric" : "2-digit",
    minute: "2-digit",
    hour12: dateDisplay.clock === "12h",
  }).format(instant)
}

const isInstant = (value: string | null | undefined): value is string =>
  Boolean(value) && Number.isFinite(Date.parse(value!))

/** The shop calendar day of an instant as `YYYY-MM-DD`; null when it is not one. */
export function shopDay(instant: string | null | undefined): string | null {
  return isInstant(instant) ? shopToday(new Date(instant)) : null
}

/** An instant as shop day and time, such as "14 Oct 2026, 14:05". */
export function formatShop(
  instant: string | null | undefined,
  fallback = "—"
): string {
  if (!isInstant(instant)) return fallback
  const date = new Date(instant)
  return `${formatDayIn(date, shopTimeZone())}, ${formatShopTime(date)}`
}

/** The shop calendar day of an instant, such as "14 Oct 2026". */
export function formatShopDay<F extends string | null = string>(
  instant: string | null | undefined,
  fallback: F = "—" as F
): string | F {
  if (!isInstant(instant)) return fallback
  return formatDayIn(new Date(instant), shopTimeZone())
}

export const formatQatarTime = formatShopTime
export const qatarDay = shopDay
export const formatQatar = formatShop
export const formatQatarDay = formatShopDay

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
