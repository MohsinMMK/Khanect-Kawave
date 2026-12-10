import type { BusinessRole } from "@/lib/business-access"
import type { Job } from "@/lib/types"
import { apiRequest } from "./http"
export type LifecycleStatus = {
  registration_enabled: boolean
  email_configured: boolean
  signup_open: boolean
  /** Google sign-in is configured on this server. */
  google_sign_in?: boolean
  /** A new shop can start with Google (registration on and Google configured). */
  google_signup_open?: boolean
}
export type CredentialPurpose = "setup" | "invite" | "reset"
/** Emailed links whose token lives in the URL fragment. */
export type FragmentPurpose =
  | CredentialPurpose
  | "shop-access"
  | "console-setup"
  | "console-email"
  | "shop-email"
export type CapabilityInspection = {
  purpose: string
  status: string
  email_masked: string
  business_name: string | null
  expires_at: string
  role?: BusinessRole
  /** Older servers omit it. */
  job?: Job
  password_ready?: boolean
  /** A setup link whose signup already chose a password; the person re-enters it. */
  password_chosen?: boolean
  /** How the invited person signs in today; either one means an existing account. */
  sign_in_methods?: { password: boolean; google: boolean }
}
export const fetchLifecycleStatus = (signal?: AbortSignal) =>
  apiRequest<LifecycleStatus>("GET", "/api/auth/lifecycle-status", {
    anonymous: true,
    signal,
  })
export const signupAccount = (body: { email: string; password: string }) =>
  apiRequest<{ accepted: boolean }>("POST", "/api/auth/signup", {
    anonymous: true,
    body,
  })
export const resendSetup = (email: string) =>
  apiRequest<{ accepted: boolean }>("POST", "/api/auth/signup/resend", {
    anonymous: true,
    body: { email },
  })
export const forgotPassword = (email: string) =>
  apiRequest<{ accepted: boolean }>("POST", "/api/auth/password/forgot", {
    anonymous: true,
    body: { email },
  })
const fragments = new Map<string, string>()
/** StrictMode-safe capture. Never place a credential in URL queries, query keys or browser storage. */
export function captureFragmentToken(purpose: FragmentPurpose) {
  const key = `${window.location.pathname}:${purpose}`
  if (window.location.hash) {
    const raw = new URLSearchParams(window.location.hash.slice(1)).get("t")
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search
    )
    fragments.delete(key)
    if (raw && raw.length <= 2048 && /^[A-Za-z0-9_.-]+$/.test(raw))
      fragments.set(key, raw)
  }
  return fragments.get(key) ?? null
}
export function clearFragmentToken(purpose: FragmentPurpose) {
  fragments.delete(`${window.location.pathname}:${purpose}`)
}
const inspections = new Map<string, Promise<CapabilityInspection>>()
export function inspectCredential(purpose: CredentialPurpose, token: string) {
  const key = `${purpose}:${token}`
  const existing = inspections.get(key)
  if (existing) return existing
  const request = apiRequest<CapabilityInspection>(
    "POST",
    purpose === "invite"
      ? "/api/auth/invitations/inspect"
      : "/api/auth/caps/inspect",
    { anonymous: true, body: { token } }
  )
  inspections.set(key, request)
  void request.finally(() => inspections.delete(key)).catch(() => undefined)
  return request
}
export function redeemCredential(
  purpose: CredentialPurpose,
  body: { token: string; password: string; name?: string; existing?: boolean }
) {
  if (purpose === "setup")
    return apiRequest<{
      approved: boolean
      ready: boolean
      /** The confirmation also signed this browser in. */
      signed_in?: boolean
    }>("POST", "/api/auth/setup/approve", {
      anonymous: true,
      receivesSession: true,
      body: { token: body.token, password: body.password },
    })
  if (purpose === "reset")
    return apiRequest<{ reset: boolean }>("POST", "/api/auth/password/reset", {
      anonymous: true,
      body: { token: body.token, new_password: body.password },
    })
  return apiRequest<{ accepted: boolean; signed_out: boolean }>(
    "POST",
    "/api/auth/invitations/accept",
    {
      anonymous: true,
      body: body.existing
        ? { token: body.token, current_password: body.password }
        : {
            token: body.token,
            new_password: body.password,
            display_name: body.name?.trim(),
          },
    }
  )
}
export function newPasswordError(password: string) {
  const length = Array.from(password).length
  return length < 15 || length > 256 || /\p{Cc}/u.test(password)
    ? "Use 15–256 characters without control characters."
    : null
}
const confirmations = new Map<string, Promise<unknown>>()
/**
 * Sends a one-use link's confirmation once per token: a page that mounts
 * twice (React's development checks) shares the first request instead of
 * spending the link and then being told it was already used.
 */
export function confirmOnce<T>(token: string, send: () => Promise<T>) {
  const existing = confirmations.get(token)
  if (existing) return existing as Promise<T>
  const request = send()
  confirmations.set(token, request)
  void request.finally(() => confirmations.delete(token)).catch(() => undefined)
  return request
}
/** Opens the link a Console email change sent to a shop person's new inbox. */
export const confirmEmailChange = (token: string) =>
  confirmOnce(token, () =>
    apiRequest<{ confirmed: boolean }>(
      "POST",
      "/api/auth/email-change/confirm",
      { anonymous: true, body: { token } }
    )
  )
