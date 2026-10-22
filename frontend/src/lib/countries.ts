/// The country list for choosing where a shop is (`docs/policies.md`, Shop
/// location). `countries.json` is the same file the API validates against
/// (`backend/src/countries.json`; a backend test keeps the copies equal):
/// each country's ISO 3166-1 code and English name, its ISO 4217 book
/// currency with that currency's minor units, and its IANA time zones.
import list from "./countries.json"
import { formatMoneyIn } from "./money"
import { formatDayInZone, formatTimeInZone } from "./qatar"
import type { ShopLocation } from "./shop-location"

export type Country = {
  /** ISO 3166-1 alpha-2, such as "QA". */
  code: string
  name: string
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
