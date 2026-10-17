import { useOptionalAuthUser } from "@/lib/auth"
import {
  confirmWithGoogle,
  GoogleWindowError,
  type StepUpProof,
} from "@/lib/google-sign-in"
import { ApiRequestError } from "@/lib/http"
import type { Translate } from "@/lib/i18n/i18n"
import type { AuthUser } from "@/lib/types"

/**
 * Sensitive changes ask for the current password. A person who signs in
 * only with Google has none, so they confirm with Google instead
 * (`docs/specs/platform.md`, Google confirmation).
 */
export function confirmsWithGoogle(user: AuthUser | null | undefined) {
  return user?.identity?.sign_in?.password === false
}

export function useConfirmsWithGoogle() {
  return confirmsWithGoogle(useOptionalAuthUser())
}

/**
 * The proof for one attempt. Call it before any other `await` in the click
 * or submit handler, so the browser lets the Google window open.
 */
export async function stepUpProof(
  withGoogle: boolean,
  password: string,
  signal?: AbortSignal
): Promise<StepUpProof> {
  if (!withGoogle) return password
  return { google_confirmation: await confirmWithGoogle(signal) }
}

/** A refused proof in plain words; other errors pass through unchanged. */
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
