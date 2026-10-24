import { ApiRequestError } from "@/lib/http"
import type { Translate } from "@/lib/i18n/i18n"

/** A wrong code reads the same in both languages; other errors keep theirs. */
export function codeProblem(error: unknown, t: Translate): string {
  if (error instanceof ApiRequestError) {
    if (error.code === "two_factor_invalid")
      return t("settings.twoFactor.codeInvalid")
    if (error.code === "two_factor_setup_missing")
      return t("settings.twoFactor.setupMissing")
    // Five wrong codes in a row pause code checks for 15 minutes (429).
    if (error.code === "two_factor_locked")
      return t("settings.twoFactor.locked")
    return error.message
  }
  return t("settings.twoFactor.failed")
}
