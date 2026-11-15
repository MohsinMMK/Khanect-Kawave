import { COUNTRIES, countryByCode } from "./countries"
import { shopLocation } from "./shop-location"

/**
 * Mobile numbers with a country code. Staff pick the country (the shop's by
 * default) and type the local number; the server saves the number in
 * international form, "+97455551234", and screens show it as
 * "+974 5555 1234". A number without a code is read as one from the shop's
 * country (`homeDial`), as the server and `whatsAppHref` read it. Calling
 * codes come from `countries.json`, the list the server also reads.
 */

export type PhoneCountry = { code: string; name: string; dial: string }

/** Qatar's code, for a shop whose country is unknown. */
const FALLBACK_DIAL = "974"

/**
 * After the shop's own country: the Gulf, then the countries most
 * customers come from. Every other country follows by name.
 */
const FAVOURITES = [
  "QA",
  "SA",
  "AE",
  "KW",
  "BH",
  "OM",
  "IN",
  "PK",
  "BD",
  "NP",
  "LK",
  "PH",
  "ID",
  "EG",
  "JO",
  "LB",
  "SY",
  "PS",
  "IQ",
  "IR",
  "YE",
  "SD",
  "MA",
  "TN",
  "DZ",
  "TR",
  "KE",
  "ET",
  "UG",
  "NG",
  "GH",
  "CN",
  "MY",
  "TH",
  "GB",
  "FR",
  "DE",
  "IT",
  "ES",
  "US",
  "CA",
  "AU",
]

/** The shop country's calling code, such as "974". */
export function homeDial(): string {
  return countryByCode(shopLocation().country_code)?.dial || FALLBACK_DIAL
}

/** Countries for the code picker: the shop's, the favourites, then the rest by name. */
export function phoneCountries(): PhoneCountry[] {
  const order = [shopLocation().country_code, ...FAVOURITES]
  const rank = (code: string) => {
    const index = order.indexOf(code)
    return index === -1 ? order.length : index
  }
  return COUNTRIES.filter((country) => country.dial)
    .map(({ code, name, dial }) => ({ code, name, dial }))
    .sort((a, b) => rank(a.code) - rank(b.code))
}

/**
 * The country a code stands for in the picker: the shop's own when it uses
 * the code, otherwise the first listed one ("1" is the United States).
 */
export function phoneCountryFor(dial: string): PhoneCountry | null {
  return phoneCountries().find((country) => country.dial === dial) ?? null
}

/** The longest code first, so +971 is never read as +97. ITU codes never prefix one another. */
const DIALS = [...new Set(COUNTRIES.map((country) => country.dial))]
  .filter(Boolean)
  .sort((a, b) => b.length - a.length)

/**
 * Splits a saved number into its country code and local part. A number
 * written with + or 00 keeps its code ("" when the code is unknown, with the
 * whole number left as the local part); one without is the shop country's.
 */
export function splitPhone(value: string): { dial: string; national: string } {
  const trimmed = value.trim()
  const international = /^(\+|00)\s*/.exec(trimmed)
  if (!international) return { dial: homeDial(), national: trimmed }
  const rest = trimmed.slice(international[0].length)
  const digits = rest.replace(/\D/g, "")
  const dial = DIALS.find((code) => digits.startsWith(code))
  if (!dial) return { dial: "", national: trimmed }
  // Drop the code's digits and any spacing or punctuation right after them.
  let seen = 0
  let index = 0
  while (index < rest.length && seen < dial.length) {
    if (/\d/.test(rest[index] ?? "")) seen += 1
    index += 1
  }
  return { dial, national: rest.slice(index).replace(/^[\s.-]+/, "") }
}

/**
 * The number as typed with its code: "+974 5555 1234". Blank stays blank, a
 * local part that already starts with + or 00 keeps its own code, and no
 * code ("") keeps the number as typed.
 */
export function composePhone(dial: string, national: string): string {
  const local = national.trim()
  if (!local || !dial || /^(\+|00)/.test(local)) return local
  return `+${dial} ${local}`
}

/**
 * How a saved number reads: a number without a code shows with the shop
 * country's, and a Qatar number's 8 digits are grouped 4 and 4.
 */
export function formatPhone(value: string): string {
  const { dial, national } = splitPhone(value)
  if (!dial) return value.trim()
  const digits = national.replace(/\D/g, "")
  const local =
    dial === "974" && /^\d{8}$/.test(digits)
      ? `${digits.slice(0, 4)} ${digits.slice(4)}`
      : national
  return local ? `+${dial} ${local}` : value.trim()
}

/**
 * The one rule for a mobile number, the server's too: 7 to 15 digits, at
 * most 32 characters, with + - ( ) . and spaces only. Blank is allowed.
 */
export function isValidPhone(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  const digits = trimmed.replace(/\D/g, "").length
  return (
    trimmed.length <= 32 &&
    digits >= 7 &&
    digits <= 15 &&
    /^[0-9+() .-]+$/.test(trimmed)
  )
}

/** What is wrong with a typed mobile number, if anything. */
export function phoneProblem(
  value: string,
  message = "The mobile number must have 7 to 15 digits."
): string | undefined {
  return isValidPhone(value) ? undefined : message
}
