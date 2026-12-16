import { ApiRequestError } from "@/lib/http"
import type { MessageKey } from "@/lib/i18n/i18n"

import type { ConsoleActionWords } from "./console-action"

/** Most questions one plan month or pack may hold. */
export const AI_QUESTIONS_MAX = 1_000_000

/** A whole number in range, or null for anything else. */
export function wholeNumber(
  raw: string,
  min: number,
  max: number
): number | null {
  const text = raw.trim()
  if (!/^\d{1,9}$/.test(text)) return null
  const value = Number(text)
  return value >= min && value <= max ? value : null
}

/** The words of an AI action; the reason and its errors read as everywhere. */
export function aiActionWords(
  title: MessageKey,
  description: MessageKey,
  submit: MessageKey,
  destructive = false
): ConsoleActionWords {
  return {
    title,
    description,
    reason: "console.approve.reason",
    reasonRequired: "console.person.reasonRequired",
    submit,
    pending: "console.saving",
    failed: "console.person.failed",
    destructive,
  }
}

/**
 * Sends a change and, when someone else changed the same thing first,
 * rereads the page before the sheet shows the refusal: the next opening
 * then starts from what is saved now.
 */
export async function sendOrReread<T>(
  send: () => Promise<T>,
  reread: () => Promise<unknown>
): Promise<T> {
  try {
    return await send()
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 409) void reread()
    throw error
  }
}
