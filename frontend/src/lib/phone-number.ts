/**
 * Mobile numbers with a country code. Staff pick the country (Qatar by
 * default) and type the local number; the saved value is "+974 5555 1234".
 * Numbers saved without a code are read as Qatar numbers, the country this
 * product serves (whatsAppHref reads them the same way).
 */

export type PhoneCountry = { name: string; dial: string }

export const DEFAULT_PHONE_DIAL = "974"

/** Qatar first, then the Gulf, then the countries most customers come from. */
export const PHONE_COUNTRIES: readonly PhoneCountry[] = [
  { name: "Qatar", dial: "974" },
  { name: "Saudi Arabia", dial: "966" },
  { name: "UAE", dial: "971" },
  { name: "Kuwait", dial: "965" },
  { name: "Bahrain", dial: "973" },
  { name: "Oman", dial: "968" },
  { name: "India", dial: "91" },
  { name: "Pakistan", dial: "92" },
  { name: "Bangladesh", dial: "880" },
  { name: "Nepal", dial: "977" },
  { name: "Sri Lanka", dial: "94" },
  { name: "Philippines", dial: "63" },
  { name: "Indonesia", dial: "62" },
  { name: "Egypt", dial: "20" },
  { name: "Jordan", dial: "962" },
  { name: "Lebanon", dial: "961" },
  { name: "Syria", dial: "963" },
  { name: "Palestine", dial: "970" },
  { name: "Iraq", dial: "964" },
  { name: "Iran", dial: "98" },
  { name: "Yemen", dial: "967" },
  { name: "Sudan", dial: "249" },
  { name: "Morocco", dial: "212" },
  { name: "Tunisia", dial: "216" },
  { name: "Algeria", dial: "213" },
  { name: "Turkey", dial: "90" },
  { name: "Kenya", dial: "254" },
  { name: "Ethiopia", dial: "251" },
  { name: "Uganda", dial: "256" },
  { name: "Nigeria", dial: "234" },
  { name: "Ghana", dial: "233" },
  { name: "China", dial: "86" },
  { name: "Malaysia", dial: "60" },
  { name: "Thailand", dial: "66" },
  { name: "UK", dial: "44" },
  { name: "France", dial: "33" },
  { name: "Germany", dial: "49" },
  { name: "Italy", dial: "39" },
  { name: "Spain", dial: "34" },
  { name: "USA / Canada", dial: "1" },
  { name: "Australia", dial: "61" },
]

/** The longest known code first, so +971 is never read as +97. */
const BY_LENGTH = [...PHONE_COUNTRIES].sort(
  (a, b) => b.dial.length - a.dial.length
)

/**
 * Splits a saved number into its country code and local part. A number
 * written with + or 00 keeps its code ("" when the code is not in the list,
 * with the whole number left as the local part); one without is Qatar's.
 */
export function splitPhone(value: string): { dial: string; national: string } {
  const trimmed = value.trim()
  const international = /^(\+|00)\s*/.exec(trimmed)
  if (!international) return { dial: DEFAULT_PHONE_DIAL, national: trimmed }
  const rest = trimmed.slice(international[0].length)
  const digits = rest.replace(/\D/g, "")
  const country = BY_LENGTH.find((item) => digits.startsWith(item.dial))
  if (!country) return { dial: "", national: trimmed }
  // Drop the code's digits and any spacing or punctuation right after them.
  let seen = 0
  let index = 0
  while (index < rest.length && seen < country.dial.length) {
    if (/\d/.test(rest[index] ?? "")) seen += 1
    index += 1
  }
  return {
    dial: country.dial,
    national: rest.slice(index).replace(/^[\s.-]+/, ""),
  }
}

/**
 * The number as saved: "+974 5555 1234". Blank stays blank, a local part
 * that already starts with + or 00 keeps its own code, and no code ("") keeps
 * the number as typed.
 */
export function composePhone(dial: string, national: string): string {
  const local = national.trim()
  if (!local || !dial || /^(\+|00)/.test(local)) return local
  return `+${dial} ${local}`
}

/**
 * How a saved number reads: a number without a code shows as a Qatar
 * number, and a Qatar number's 8 digits are grouped 4 and 4.
 */
export function formatPhone(value: string): string {
  const { dial, national } = splitPhone(value)
  if (!dial) return value.trim()
  const digits = national.replace(/\D/g, "")
  const local =
    dial === DEFAULT_PHONE_DIAL && /^\d{8}$/.test(digits)
      ? `${digits.slice(0, 4)} ${digits.slice(4)}`
      : national
  return local ? `+${dial} ${local}` : value.trim()
}
