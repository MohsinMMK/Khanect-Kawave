/// The country list for choosing where a shop is (`docs/policies.md`, Shop
/// location). `countries.json` is the same file the API validates against
/// (`backend/src/countries.json`; a backend test keeps the copies equal):
/// each country's ISO 3166-1 code, English name and calling code, its ISO 4217 book
/// currency with that currency's minor units, and its IANA time zones.
import list from "./countries.json"
import { formatMoneyIn } from "./money"
import { formatDayInZone, formatTimeInZone } from "./shop-time"
import type { ShopLocation } from "./shop-location"

export type Country = {
  /** ISO 3166-1 alpha-2, such as "QA". */
  code: string
  name: string
  /** Calling code, digits only, such as "974"; "1" for every NANP member. */
  dial: string
  /** ISO 4217 book currency, such as "QAR". */
  currency: string
  /** The currency's minor units: 0, 2 or 3. */
  minor_units: number
  /** IANA zones; with one the shop gets it, with several the owner picks. */
  zones: string[]
}

/** Every country, sorted by English name. */
export const COUNTRIES: readonly Country[] = list

const BY_CODE = new Map(COUNTRIES.map((country) => [country.code, country]))

export function countryByCode(code: string | null | undefined): Country | null {
  return (code && BY_CODE.get(code)) || null
}

/**
 * The location a country gives a shop, with `timeZone` when the country has
 * several zones; null for an unknown country or a zone outside it, and when
 * a country with several zones has none chosen yet.
 */
export function locationFor(
  code: string,
  timeZone?: string | null
): ShopLocation | null {
  const country = countryByCode(code)
  if (!country) return null
  const zone =
    timeZone ?? (country.zones.length === 1 ? country.zones[0] : null)
  if (!zone || !country.zones.includes(zone)) return null
  return {
    country_code: country.code,
    time_zone: zone,
    base_currency: country.currency,
    money_scale: country.minor_units,
  }
}

export type LocationSample = { date: string; time: string; price: string }

/**
 * How a location reads on this device: `instant` (now by default) as a date
 * and time in its zone, and a sample price of 1,250 and a half in its
 * currency, such as "KWD 1,250.500" or "JPY 1,250".
 */
export function formatLocationSample(
  location: ShopLocation,
  instant: Date = new Date()
): LocationSample {
  const scale = location.money_scale
  const price = scale === 0 ? "1250" : `1250.${"5".padEnd(scale, "0")}`
  return {
    date: formatDayInZone(instant, location.time_zone),
    time: formatTimeInZone(instant, location.time_zone),
    price: formatMoneyIn(price, location.base_currency, scale),
  }
}

/** A country's currency by name, such as "Qatari riyal (QAR)". */
export function currencyLabel(country: Country): string {
  try {
    const name = new Intl.DisplayNames("en", { type: "currency" }).of(
      country.currency
    )
    return name && name !== country.currency
      ? `${name} (${country.currency})`
      : country.currency
  } catch {
    return country.currency
  }
}

/** A zone's UTC offset at `instant`, such as "UTC+3" or "UTC−5:30". */
export function zoneOffset(zone: string, instant: Date = new Date()): string {
  const name =
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      timeZoneName: "shortOffset",
    })
      .formatToParts(instant)
      .find((part) => part.type === "timeZoneName")?.value ?? "GMT"
  const offset = name.replace("GMT", "").replace("-", "−")
  return /^([+−]0)?$/.test(offset) ? "UTC" : `UTC${offset}`
}

export type ZoneChoice = { zone: string; label: string }

/** A zone's city, such as "Doha" or "New York". */
function zoneCity(zone: string): string {
  return (zone.split("/").at(-1) ?? zone).replaceAll("_", " ")
}

/** A zone as its city and offset at `instant`, such as "Doha (UTC+3)". */
export function zoneLabel(zone: string, instant: Date = new Date()): string {
  return `${zoneCity(zone)} (${zoneOffset(zone, instant)})`
}

/**
 * A country's zones for a picker, west to east, as "Chicago (UTC−5)": the
 * zone's city and its offset at `instant`.
 */
export function zoneChoices(
  country: Country,
  instant: Date = new Date()
): ZoneChoice[] {
  const offsetMinutes = (zone: string) => {
    const match = /UTC([−+])(\d+)(?::(\d+))?/.exec(zoneOffset(zone, instant))
    if (!match) return 0
    const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0)
    return match[1] === "−" ? -minutes : minutes
  }
  return country.zones
    .map((zone) => ({
      zone,
      city: zoneCity(zone),
      offset: offsetMinutes(zone),
    }))
    .sort((a, b) => a.offset - b.offset || a.city.localeCompare(b.city))
    .map(({ zone }) => ({ zone, label: zoneLabel(zone, instant) }))
}

/** This device's zone when it is one of the country's, so it can be offered first. */
export function deviceZoneIn(country: Country): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return country.zones.includes(zone) ? zone : null
  } catch {
    return null
  }
}

/** Whether a country matches typed search text by name or code. */
export function countryMatches(country: Country, search: string): boolean {
  const query = search.trim().toLocaleLowerCase()
  if (!query) return true
  return (
    country.name.toLocaleLowerCase().includes(query) ||
    country.code.toLocaleLowerCase() === query ||
    country.currency.toLocaleLowerCase() === query
  )
}

/**
 * Every zone any country uses, and UTC, for a person's own time zone, west
 * to east, as "Doha (UTC+3)".
 */
export function allZoneChoices(instant: Date = new Date()): ZoneChoice[] {
  const zones = [...new Set(COUNTRIES.flatMap((country) => country.zones))]
  const everyZone: Country = {
    code: "",
    name: "",
    dial: "",
    currency: "",
    minor_units: 0,
    zones: ["UTC", ...zones],
  }
  return zoneChoices(everyZone, instant)
}
