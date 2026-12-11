import type { EncodedImage } from "./image-compress"
import { apiRequest } from "./http"
import { businessQueryKey } from "./session-runtime"
import { isRecord } from "./utils"

/**
 * The signed-in person's own Settings calls beyond the profile: their
 * picture, Communication emails and two-factor sign-in. Every route acts on
 * the person in the session; the server checks each one.
 */

export const accountQueryKeys = {
  avatars: () => businessQueryKey(["account", "avatars"]),
  notifications: () => businessQueryKey(["account", "notifications"]),
  onboarding: () => businessQueryKey(["account", "onboarding"]),
  twoFactor: () => businessQueryKey(["account", "two-factor"]),
}

// --- Pictures ---------------------------------------------------------------

/** One person's picture; `version` changes with it. */
export type AvatarVersion = { user_id: string; version: string }

export type AvatarDirectory = { avatars: AvatarVersion[] }

/**
 * The people in this shop with a picture (`GET /api/staff/avatars`). Entries
 * that are not a picture version are left out, so a bad answer shows
 * initials instead of breaking the page.
 */
export async function fetchAvatarDirectory(
  signal?: AbortSignal
): Promise<AvatarDirectory> {
  const body = await apiRequest<unknown>("GET", "/api/staff/avatars", {
    signal,
  })
  const entries =
    isRecord(body) && Array.isArray(body.avatars) ? body.avatars : []
  return {
    avatars: entries.filter(
      (entry): entry is AvatarVersion =>
        isRecord(entry) &&
        typeof entry.user_id === "string" &&
        typeof entry.version === "string"
    ),
  }
}

/** The picture of one person; `version` makes browsers fetch a new one. */
export function staffAvatarUrl(userId: string, version: string): string {
  return `/api/staff/${encodeURIComponent(userId)}/avatar?v=${encodeURIComponent(version)}`
}

/** The picture version for `userId`, or `null` without one. */
export function avatarVersionOf(
  directory: AvatarDirectory | undefined,
  userId: string
): string | null {
  return (
    directory?.avatars.find((entry) => entry.user_id === userId)?.version ??
    null
  )
}

export function setOwnAvatar(image: EncodedImage): Promise<void> {
  return apiRequest<void>("POST", "/api/account/avatar", { body: image })
}

export function removeOwnAvatar(): Promise<void> {
  return apiRequest<void>("DELETE", "/api/account/avatar")
}

// --- Communication ----------------------------------------------------------

export type NotificationPreferences = {
  payment_received: boolean
  invoice_overdue: boolean
  quote_decided: boolean
  weekly_summary: boolean
}

export type NotificationKey = keyof NotificationPreferences

export type NotificationSettings = NotificationPreferences & {
  /** Where the emails go; `null` when this account has no verified email. */
  email: string | null
  /** False when there is no email or this server cannot send mail. */
  email_available: boolean
}

export function fetchNotificationSettings(
  signal?: AbortSignal
): Promise<NotificationSettings> {
  return apiRequest<NotificationSettings>("GET", "/api/account/notifications", {
    signal,
  })
}

export function saveNotificationPreferences(
  preferences: NotificationPreferences
): Promise<NotificationSettings> {
  return apiRequest<NotificationSettings>("PUT", "/api/account/notifications", {
    body: preferences,
  })
}

// --- Onboarding -------------------------------------------------------------

/**
 * The welcome, tour and tips this person has already seen, by short name
 * (`welcome`, `tour.shell`, `tip.sell`). They follow the person on every
 * device; Settings › Help › Show tips again clears them.
 */
export type OnboardingMarks = { marks: string[] }

export function fetchOnboardingMarks(
  signal?: AbortSignal
): Promise<OnboardingMarks> {
  return apiRequest<OnboardingMarks>("GET", "/api/account/onboarding", {
    signal,
  })
}

export function saveOnboardingMark(mark: string): Promise<OnboardingMarks> {
  return apiRequest<OnboardingMarks>(
    "PUT",
    `/api/account/onboarding/${encodeURIComponent(mark)}`
  )
}

export function resetOnboardingMarks(): Promise<void> {
  return apiRequest<void>("DELETE", "/api/account/onboarding")
}

// --- Two-factor sign-in -----------------------------------------------------

export type TwoFactorStatus = {
  enabled: boolean
  recovery_codes_left: number
}

export type TwoFactorSetup = {
  /** Base32 secret for typing into an authenticator app by hand. */
  secret: string
  /** `otpauth://` link the QR code carries. */
  otpauth_uri: string
}

export type RecoveryCodes = { recovery_codes: string[] }

/** Six digits from an authenticator app, or a recovery code. */
export const TWO_FACTOR_CODE_MAX_CHARS = 32

export function fetchTwoFactorStatus(
  signal?: AbortSignal
): Promise<TwoFactorStatus> {
  return apiRequest<TwoFactorStatus>("GET", "/api/auth/two-factor", { signal })
}

/** Starts (or restarts) setup with a new secret; not on until confirmed. */
export function beginTwoFactorSetup(
  currentPassword: string
): Promise<TwoFactorSetup> {
  return apiRequest<TwoFactorSetup>("POST", "/api/auth/two-factor/setup", {
    body: { current_password: currentPassword },
  })
}

/** Turns two-factor on with the first code; returns the recovery codes. */
export function enableTwoFactor(code: string): Promise<RecoveryCodes> {
  return apiRequest<RecoveryCodes>("POST", "/api/auth/two-factor/enable", {
    body: { code: code.trim() },
  })
}

export function disableTwoFactor(code: string): Promise<void> {
  return apiRequest<void>("POST", "/api/auth/two-factor/disable", {
    body: { code: code.trim() },
  })
}

/** Replaces every recovery code; the old ones stop working. */
export function regenerateRecoveryCodes(code: string): Promise<RecoveryCodes> {
  return apiRequest<RecoveryCodes>(
    "POST",
    "/api/auth/two-factor/recovery-codes",
    { body: { code: code.trim() } }
  )
}
