import type { AppearanceLanguage } from "./appearance"
import type { BusinessRole } from "./business-access"
import { stepUpBody, type StepUpProof } from "./google-sign-in"
import { apiRequest } from "./http"
import type { Translate } from "./i18n/i18n"
import { businessQueryKey } from "./session-runtime"
import { shopTimeZone } from "./shop-location"
import type { AuthUser } from "./types"

/**
 * The signed-in person's own account calls for Settings › Profile: their
 * name, password, signed-in sessions and shops. The server checks every one;
 * these helpers only shape requests and the rules shown beside the fields.
 */

/** One live sign-in of this person (`GET /api/auth/sessions`). */
export type SignedInSession = {
  session_id: string
  /** `legacy-public` for single-shop accounts. */
  business_id: string
  created_at: string
  expires_at: string
  last_seen_at: string
  /** The browser string recorded at sign-in; `null` on older sign-ins. */
  user_agent?: string | null
  /** The sign-in this browser is using. */
  current: boolean
}

export type SignedInSessionList = { sessions: SignedInSession[] }

/** A shop this person belongs to (`GET /api/auth/businesses`). */
export type MyBusiness = {
  business_id: string
  display_name: string | null
  role: BusinessRole
  /** Waiting for approval (Shop access). Older servers omit it. */
  access_pending?: boolean
  /** Paused by Khanect: opening it answers `shop_suspended`. */
  suspended?: boolean
  /** How far it has got. Older servers omit it. */
  status?: "setup" | "waiting" | "declined" | "open"
}

export type MyBusinessList = { businesses: MyBusiness[] }

/** Display name limits, matching `PATCH /api/auth/profile`. */
export const DISPLAY_NAME_MAX_CHARS = 80

/**
 * New password limits. Every self-service change uses the managed rule
 * (`validate_managed_password` in `backend/src/auth/credentials.rs`), for
 * single-shop accounts too.
 */
export const NEW_PASSWORD_MIN_CHARS = 15
export const NEW_PASSWORD_MAX_CHARS = 256

const CONTROL_CHARACTER = /\p{Cc}/u

/** Unicode characters, not UTF-16 units, as the server counts them. */
export function characterCount(value: string): number {
  return value.match(/./gsu)?.length ?? 0
}

/** Whether the text holds a control character, which names refuse. */
export function hasControlCharacter(value: string): boolean {
  return CONTROL_CHARACTER.test(value)
}

export type DisplayNameProblem = "required" | "tooLong" | "notAllowed"

/** Why a display name would be refused, after trimming; undefined when fine. */
export function displayNameProblem(
  value: string
): DisplayNameProblem | undefined {
  const name = value.trim()
  if (!name) return "required"
  if (characterCount(name) > DISPLAY_NAME_MAX_CHARS) return "tooLong"
  if (hasControlCharacter(name)) return "notAllowed"
  return undefined
}

export type NewPasswordProblem = "length" | "notAllowed"

/** Why a new password would be refused; undefined when it meets the rule. */
export function newPasswordProblem(
  value: string
): NewPasswordProblem | undefined {
  const count = characterCount(value)
  if (count < NEW_PASSWORD_MIN_CHARS || count > NEW_PASSWORD_MAX_CHARS)
    return "length"
  if (CONTROL_CHARACTER.test(value)) return "notAllowed"
  return undefined
}

export const profileQueryKeys = {
  /** Scoped to the session, so a switch or sign-out drops the old list. */
  sessions: () => businessQueryKey(["auth", "sessions"]),
  /** Every list of the person's shops (`useBusinessChoices`). */
  businesses: () => businessQueryKey(["auth", "businesses"]),
  team: () => businessQueryKey(["profile", "team-admins"]),
}

/** Saves the person's display name; managed accounts only. */
export function updateDisplayName(displayName: string): Promise<AuthUser> {
  return apiRequest<AuthUser>("PATCH", "/api/auth/profile", {
    body: { display_name: displayName.trim() },
  })
}

export function fetchSignedInSessions(
  signal?: AbortSignal
): Promise<SignedInSessionList> {
  return apiRequest<SignedInSessionList>("GET", "/api/auth/sessions", {
    signal,
  })
}

/** Signs out one of this person's sessions. */
export function signOutSession(sessionId: string): Promise<void> {
  return apiRequest<void>(
    "DELETE",
    `/api/auth/sessions/${encodeURIComponent(sessionId)}`
  )
}

/** Ends every other sign-in of this person; this one stays signed in. */
export function signOutOtherSessions(): Promise<{ signed_out: number }> {
  return apiRequest<{ signed_out: number }>(
    "POST",
    "/api/auth/sessions/sign-out-others"
  )
}

export type PasswordChangeResult = { signed_out: boolean }

/** Changes the password and signs out every session, this one included. */
export function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<PasswordChangeResult> {
  return apiRequest<PasswordChangeResult>("POST", "/api/auth/password-change", {
    body: { current_password: currentPassword, new_password: newPassword },
  })
}

export function fetchMyBusinesses(
  signal?: AbortSignal
): Promise<MyBusinessList> {
  return apiRequest<MyBusinessList>("GET", "/api/auth/businesses", { signal })
}

/** Starts another shop owned by the signed-in person; the session stays put. */
export function createMyBusiness(
  businessName: string
): Promise<{ business_id: string }> {
  return apiRequest<{ business_id: string }>("POST", "/api/auth/businesses", {
    body: { business_name: businessName },
  })
}

/** Active admins of the current shop, read only to explain the last-owner rule. */
export async function fetchActiveAdminCount(
  signal?: AbortSignal
): Promise<number> {
  const team = await apiRequest<{
    members: { role: BusinessRole; status: string }[]
  }>("GET", "/api/business/team", { signal })
  return team.members.filter(
    (member) => member.role === "admin" && member.status === "active"
  ).length
}

export type LeaveShopCommand = {
  expected_membership_version: number
  idempotency_key: string
}

export type LeaveShopResult = {
  identity_id: string
  status: string
  membership_version: number
}

/** Leaves the current shop (`POST /api/business/leave`) behind a step-up. */
export function leaveCurrentShop(
  command: LeaveShopCommand,
  proof: StepUpProof
): Promise<LeaveShopResult> {
  return apiRequest<LeaveShopResult>("POST", "/api/business/leave", {
    body: { ...command, ...stepUpBody(proof) },
  })
}

/** Western digits in both languages, as the rest of the app shows numbers. */
function locale(language: AppearanceLanguage): string {
  return language === "ar" ? "ar-QA-u-nu-latn" : "en-GB"
}

/** A sign-in moment as shop wall time, such as “3 Oct 2026, 14:05”. */
export function formatSignedInAt(
  value: string,
  language: AppearanceLanguage
): string {
  const instant = new Date(value)
  if (Number.isNaN(instant.getTime())) return value
  return new Intl.DateTimeFormat(locale(language), {
    timeZone: shopTimeZone(),
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(instant)
}

/** How long ago, such as “2 minutes ago”; under a minute reads “just now”. */
export function formatLastActive(
  value: string,
  now: number,
  language: AppearanceLanguage,
  t: Translate
): string {
  const instant = Date.parse(value)
  if (!Number.isFinite(instant)) return value
  const seconds = Math.max(0, Math.round((now - instant) / 1000))
  if (seconds < 60) return t("settings.profile.justNow")
  const format = new Intl.RelativeTimeFormat(locale(language), {
    numeric: "auto",
  })
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return format.format(-minutes, "minute")
  const hours = Math.round(minutes / 60)
  if (hours < 24) return format.format(-hours, "hour")
  return format.format(-Math.round(hours / 24), "day")
}

/** First word, then the rest: “Mohammed Al Thani” → Mohammed / Al Thani. */
export function splitDisplayName(name: string): {
  first: string
  last: string
} {
  const trimmed = name.trim()
  const space = trimmed.search(/\s/)
  if (space < 0) return { first: trimmed, last: "" }
  return {
    first: trimmed.slice(0, space),
    last: trimmed.slice(space).trim(),
  }
}

/** The display name saved for a first and last name. */
export function joinDisplayName(first: string, last: string): string {
  return [first.trim(), last.trim()].filter(Boolean).join(" ")
}
