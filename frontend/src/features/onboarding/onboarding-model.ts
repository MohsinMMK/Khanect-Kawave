import type { BusinessConfigurationSettings } from "@/lib/business-configuration"
import { SHOP_NAME_LIMIT_MESSAGE } from "@/features/settings/settings-model"

export const DEFAULT_SHOP_NAME = "Khanect shop"
export const SHOP_NAME_MAX_BYTES = 120

export const ONBOARDING_STEPS = 5
export const SHOP_STEP = 0
export const PROFILE_STEP = 1
export const CONTACT_STEP = 2
export const DOCUMENTS_STEP = 3
export const DONE_STEP = 4

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The placeholder name a new shop starts with never prefills the field. */
export function prefilledShopName(
  stored: string,
  displayName: string | null | undefined
) {
  if (stored !== DEFAULT_SHOP_NAME) return stored
  const signupName = displayName?.trim()
  return signupName && signupName !== DEFAULT_SHOP_NAME ? signupName : ""
}

/** The only currency the books support today (`docs/policies.md`). */
export const BOOKS_CURRENCY = "QAR"
export const DEFAULT_COUNTRY = "QA"

/**
 * Where the shop operates, with the currency that country uses. The choice
 * shows which currency the books would keep; only Qatar can continue today.
 */
const COUNTRY_CURRENCIES: Readonly<Record<string, string>> = {
  QA: "QAR",
  AE: "AED",
  BD: "BDT",
  BH: "BHD",
  EG: "EGP",
  FR: "EUR",
  DE: "EUR",
  IN: "INR",
  JO: "JOD",
  KW: "KWD",
  LB: "LBP",
  NP: "NPR",
  OM: "OMR",
  PK: "PKR",
  PH: "PHP",
  SA: "SAR",
  LK: "LKR",
  TR: "TRY",
  GB: "GBP",
  US: "USD",
}

export function currencyForCountry(country: string): string | null {
  return COUNTRY_CURRENCIES[country] ?? null
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" })
const currencyNames = new Intl.DisplayNames(["en"], { type: "currency" })

export function countryName(country: string) {
  return regionNames.of(country) ?? country
}

/** "Qatari Riyal (QAR)" */
export function currencyName(currency: string) {
  return `${currencyNames.of(currency) ?? currency} (${currency})`
}

/** Qatar first, then the rest by English name. */
export const COUNTRY_OPTIONS: readonly { value: string; label: string }[] = [
  DEFAULT_COUNTRY,
  ...Object.keys(COUNTRY_CURRENCIES)
    .filter((code) => code !== DEFAULT_COUNTRY)
    .sort((a, b) => countryName(a).localeCompare(countryName(b), "en")),
].map((code) => ({ value: code, label: countryName(code) }))

/** Why the books cannot start in this country yet; null when they can. */
export function countryError(country: string): string | null {
  return currencyForCountry(country) === BOOKS_CURRENCY
    ? null
    : `Khanect Kawave keeps books in Qatari riyal for now, so it is only available to shops in Qatar.`
}

/**
 * The locations setup offers: only those whose currency the books keep,
 * which is Qatar alone until other currencies are decided (owner decision,
 * 18 Oct 2026; O17 in docs/status.md). The full country-to-currency mapping
 * above stays for that work.
 */
export const SETUP_COUNTRY_OPTIONS: readonly {
  value: string
  label: string
}[] = COUNTRY_OPTIONS.filter((option) => countryError(option.value) === null)

/** Mirrors the server rule: trimmed UTF-8 byte length, not UTF-16 `maxLength`. */
export function shopNameError(name: string): string | null {
  const bytes = new TextEncoder().encode(name.trim()).length
  if (bytes < 1) return "Shop name is required."
  if (bytes > SHOP_NAME_MAX_BYTES) return SHOP_NAME_LIMIT_MESSAGE
  return null
}

export function contactEmailError(email: string): string | null {
  if (!email.trim()) return null
  if (!EMAIL_PATTERN.test(email.trim()))
    return "Enter a valid email address or leave it blank."
  return null
}

export function hasSavedContact(
  settings: Pick<
    BusinessConfigurationSettings,
    "business_address" | "business_phone" | "business_email"
  >
) {
  return [
    settings.business_address,
    settings.business_phone,
    settings.business_email,
  ].some((value) => Boolean(value?.trim()))
}
