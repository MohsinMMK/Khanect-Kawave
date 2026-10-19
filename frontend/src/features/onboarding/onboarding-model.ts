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
