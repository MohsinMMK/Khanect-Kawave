import { GoogleWindowError } from "@/lib/google-sign-in"
import { ApiRequestError } from "@/lib/http"
import type { Translate } from "@/lib/i18n/i18n"

/*
 * Sensitive changes ask for the current password. A Google-only account
 * cannot reach them: the server refuses every such route with
 * `password_required` until the first password exists, and the app sends
 * the person to `/create-password` first (`docs/specs/platform.md`,
 * Google-only accounts). So these screens always ask for the password.
 */

/**
 * A refused proof in plain words; other errors pass through unchanged.
 * `withGoogle` is true only where the proof was a Google confirmation.
 */
export function stepUpFailure(
  error: unknown,
  withGoogle: boolean,
  t: Translate
): unknown {
  if (error instanceof ApiRequestError && error.status === 401)
    return new Error(
      withGoogle
        ? t("settings.profile.stepUp.googleRefused")
        : t("settings.profile.passwordDialog.wrongCurrent")
    )
  if (error instanceof GoogleWindowError && error.code === "closed")
    return new Error(t("settings.profile.stepUp.googleCancelled"))
  return error
}
