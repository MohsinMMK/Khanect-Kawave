import { ApiRequestError } from "@/lib/http"
import type { Translate } from "@/lib/i18n/i18n"

import type { AiProvider } from "./ai-api"
import { AI_PROVIDER_NAMES } from "./ai-format"

/** Something about the key was refused, not the password. */
export const isKeyProblem = (error: unknown): boolean =>
  error instanceof ApiRequestError &&
  (error.code.startsWith("ai_key_") || error.code === "validation_failed")

/** The page is out of date, so the next try needs a new read. */
export const isOutOfDate = (error: unknown): boolean =>
  error instanceof ApiRequestError && [404, 409].includes(error.status)

/** The refusal belongs to what was typed as the key. */
export const isWrongKey = (error: unknown): boolean =>
  isKeyProblem(error) &&
  (error as ApiRequestError).code !== "ai_key_unreachable"

/**
 * A refused change of the AI settings in plain words. Anything without words
 * of its own here passes through, and shows as every other failure does.
 */
export function aiFailure(
  error: unknown,
  t: Translate,
  provider?: AiProvider
): unknown {
  if (!(error instanceof ApiRequestError)) return error
  const company = AI_PROVIDER_NAMES[provider ?? "openai"]
  switch (error.code) {
    case "ai_key_refused":
      return new Error(t("settings.ai.error.refused", { company }))
    case "validation_failed":
      // Only a key is typed here; everything else is picked from a list.
      if (provider) return new Error(t("settings.ai.error.wholeKey"))
      break
    case "ai_key_no_credit":
      return new Error(t("settings.ai.error.noCredit", { company }))
    case "ai_key_unreachable":
      return new Error(t("settings.ai.error.unreachable", { company }))
    case "ai_own_key_unavailable":
      return new Error(t("settings.ai.error.ownKeyOff"))
    case "ai_no_key":
      return new Error(t("settings.ai.error.noKey"))
    case "ai_paused":
      return new Error(t("settings.ai.error.kawaveOff"))
  }
  if (error.status === 429) return new Error(t("settings.ai.error.tooMany"))
  if (isOutOfDate(error)) return new Error(t("settings.ai.error.changed"))
  return error
}
