import { apiRequest, ApiRequestError } from "./http"

/**
 * Google sign-in (`docs/specs/platform.md`). Sign in, sign up and invite
 * acceptance leave the app for Google and come back through the server
 * callback. Linking and confirming open a small Google window instead, so
 * the open dialog keeps its state; `/auth/google/done` reports the result
 * back over a same-origin channel and closes itself.
 */
export type GoogleEntryPurpose = "sign_in" | "sign_up" | "invite"

/** Codes the server callback adds as `?google=` on the page it returns to. */
export const GOOGLE_RESULT_CODES = [
  "cancelled",
  "expired",
  "no_account",
  "signup_closed",
  "email_blocked",
  "email_mismatch",
  "link_required",
  "already_linked",
  "shop_suspended",
  "unavailable",
] as const
export type GoogleResultCode = (typeof GOOGLE_RESULT_CODES)[number]

export function parseGoogleResult(
  value: unknown
): GoogleResultCode | undefined {
  return GOOGLE_RESULT_CODES.find((code) => code === value)
}

/** `validateSearch` for pages the callback returns to; `google` stays optional. */
export function googleSearch(search: Record<string, unknown>): {
  google?: GoogleResultCode
} {
  const google = parseGoogleResult(search.google)
  return google ? { google } : {}
}

/** Plain words for each callback code, shown in the page's Alert. */
export function googleResultMessage(code: GoogleResultCode): {
  title: string
  message: string
} {
  switch (code) {
    case "cancelled":
      return {
        title: "Google sign-in stopped",
        message: "Google sign-in was cancelled. Try again when you are ready.",
      }
    case "expired":
      return {
        title: "Google sign-in timed out",
        message: "That Google sign-in took too long. Try again.",
      }
    case "no_account":
      return {
        title: "No account for this Google email",
        message:
          "Sign up to start a shop, or open the invitation from your shop owner.",
      }
    case "signup_closed":
      return {
        title: "Sign-up is closed",
        message: "New shops can’t sign up right now.",
      }
    case "email_blocked":
      return {
        title: "This email can’t be used",
        message:
          "Kawave can’t be used with this email address. Use another one.",
      }
    case "email_mismatch":
      return {
        title: "Different Google email",
        message:
          "Use the Google account with the email that received the invitation.",
      }
    case "link_required":
      return {
        title: "Sign in with your password first",
        message:
          "This email already has an account or a sign-up waiting. Finish it with your password or email link, then connect Google in Profile.",
      }
    case "already_linked":
      return {
        title: "Google account already in use",
        message:
          "This Google account or email is already connected to another sign-in.",
      }
    case "shop_suspended":
      return {
        title: "Shop paused",
        message: "This shop is paused. Contact Kawave.",
      }
    case "unavailable":
      return {
        title: "Google sign-in unavailable",
        message: "We couldn’t reach Google. Try again in a few minutes.",
      }
  }
}

/** A failed Google start, in the same words as the callback codes. */
export function googleStartError(error: unknown): {
  title: string
  message: string
  retryable: false
} {
  if (error instanceof ApiRequestError && error.status === 429)
    return {
      title: "Sign-in paused",
      message: "Too many sign-in attempts. Wait a few minutes and try again.",
      retryable: false,
    }
  if (error instanceof ApiRequestError && error.code === "signup_closed")
    return { ...googleResultMessage("signup_closed"), retryable: false }
  return { ...googleResultMessage("unavailable"), retryable: false }
}

type StartResponse = { authorization_url: string }

/**
 * The full-page move to Google. Kept on an object so tests can watch it;
 * jsdom does not let them replace `window.location.assign`.
 */
export const googleNavigation = {
  assign(url: string) {
    window.location.assign(url)
  },
}

/**
 * Leaves the app for Google. Cookies are included so the server can set the
 * browser binding that only this browser can finish with.
 */
export async function continueWithGoogle(
  purpose: GoogleEntryPurpose,
  extra: { business_name?: string; invite_token?: string } = {}
): Promise<void> {
  const started = await apiRequest<StartResponse>(
    "POST",
    "/api/auth/google/start",
    { body: { purpose, ...extra } }
  )
  googleNavigation.assign(started.authorization_url)
}

const CHANNEL = "kawave-google"
const WINDOW_NAME = "kawave-google"
const WAIT_LIMIT_MS = 10 * 60 * 1000

export type GoogleWindowResult = "linked" | "confirmed"
/**
 * `window` is the server's tag for one Google window, so a result from a
 * window another tab opened never finishes this one. A report without a tag
 * belongs to no waiting window and is ignored.
 */
export type GoogleWindowMessage =
  | { result: GoogleWindowResult; window?: string }
  | { error: GoogleResultCode; window?: string }

/** The server's window tag on `/auth/google/done`: 16 hex characters. */
export function parseGoogleWindowTag(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9a-f]{16}$/.test(value)
    ? value
    : undefined
}

type WindowStartResponse = StartResponse & { window: string }

export class GoogleWindowError extends Error {
  readonly code: GoogleResultCode | "blocked" | "closed"
  constructor(code: GoogleWindowError["code"], message: string) {
    super(message)
    this.code = code
  }
}

/** Called by `/auth/google/done` inside the Google window. */
export function reportGoogleWindowResult(message: GoogleWindowMessage) {
  if (typeof BroadcastChannel === "undefined") return
  const channel = new BroadcastChannel(CHANNEL)
  channel.postMessage(message)
  channel.close()
}

/**
 * Opens the Google window synchronously (inside the click, so it is not
 * blocked), then points it at Google once the server answers. Resolves when
 * the done page reports `expected`; Cancel in the calling dialog aborts.
 */
async function runGoogleWindow(
  expected: GoogleWindowResult,
  begin: () => Promise<WindowStartResponse>,
  signal?: AbortSignal
): Promise<void> {
  const popup = window.open("", WINDOW_NAME, "popup,width=480,height=680")
  if (!popup)
    throw new GoogleWindowError(
      "blocked",
      "Your browser blocked the Google window. Allow pop-ups for this site and try again."
    )
  const channel =
    typeof BroadcastChannel === "undefined"
      ? null
      : new BroadcastChannel(CHANNEL)
  // Set once the server answers; messages for other windows are ignored.
  let tag: string | null = null
  try {
    const waiting = new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () =>
          reject(
            new GoogleWindowError(
              "expired",
              googleResultMessage("expired").message
            )
          ),
        WAIT_LIMIT_MS
      )
      const stop = (error: Error) => {
        window.clearTimeout(timer)
        reject(error)
      }
      signal?.addEventListener("abort", () =>
        stop(new GoogleWindowError("closed", "Google check cancelled."))
      )
      if (channel)
        channel.onmessage = (event: MessageEvent<GoogleWindowMessage>) => {
          const data = event.data
          if (tag === null || data.window !== tag) return
          if ("result" in data) {
            if (data.result !== expected) return
            window.clearTimeout(timer)
            resolve()
          } else if ("error" in data) {
            const code = parseGoogleResult(data.error) ?? "unavailable"
            stop(new GoogleWindowError(code, googleResultMessage(code).message))
          }
        }
    })
    // Avoid an unhandled rejection while the start request is in flight.
    waiting.catch(() => undefined)
    const started = await begin()
    tag = started.window
    popup.location.href = started.authorization_url
    await waiting
  } catch (error) {
    if (!popup.closed) popup.close()
    throw error
  } finally {
    channel?.close()
  }
}

/** Connect Google to the signed-in account; the password proves it is you. */
export function linkGoogle(currentPassword: string, signal?: AbortSignal) {
  return runGoogleWindow(
    "linked",
    () =>
      apiRequest<WindowStartResponse>("POST", "/api/auth/google/link", {
        body: { current_password: currentPassword },
      }),
    signal
  )
}

/**
 * Google in place of a password for a sensitive change. The returned
 * confirmation works once, for this session, within five minutes.
 */
export async function confirmWithGoogle(signal?: AbortSignal): Promise<string> {
  let confirmation = ""
  await runGoogleWindow(
    "confirmed",
    async () => {
      const started = await apiRequest<
        WindowStartResponse & { confirmation: string }
      >("POST", "/api/auth/google/confirm")
      confirmation = started.confirmation
      return started
    },
    signal
  )
  return confirmation
}

/** A sensitive change's proof: the current password or a Google confirmation. */
export type StepUpProof = string | { google_confirmation: string }

export type StepUpBody =
  | { current_password: string }
  | { google_confirmation: string }

export function stepUpBody(proof: StepUpProof): StepUpBody {
  return typeof proof === "string" ? { current_password: proof } : proof
}

/** Disconnect Google. Signs the person out everywhere. */
export function unlinkGoogle(proof: StepUpProof) {
  return apiRequest<{ signed_out: boolean }>(
    "POST",
    "/api/auth/google/unlink",
    { body: stepUpBody(proof) }
  )
}

/**
 * First password for a Google-only account. Within ten minutes of the Google
 * sign-in that opened this session the server needs nothing more; after that
 * it answers `google_confirmation_required` and the caller confirms with
 * Google first. On success every other session ends and this browser gets a
 * fresh one (`signed_out: false`); `signed_out: true` means sign in again.
 */
export function setFirstPassword(
  newPassword: string,
  googleConfirmation?: string
) {
  return apiRequest<{ signed_out: boolean }>("POST", "/api/auth/password-set", {
    body: {
      new_password: newPassword,
      ...(googleConfirmation
        ? { google_confirmation: googleConfirmation }
        : {}),
    },
  })
}
