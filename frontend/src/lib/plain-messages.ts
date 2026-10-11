/**
 * Shared plain-language messages. Screens use these instead of repeating
 * near-identical wording, so staff see one sentence for the same situation.
 */

/**
 * Shown when a save or send may or may not have worked, for example when the
 * connection dropped after the request left. Trying again is always safe
 * because the same action is never applied twice.
 */
export const UNCERTAIN_OUTCOME_MESSAGE =
  "We couldn't confirm this was saved. Try again — it won't be saved twice."

/** Generic failure when the server gave no readable reason. */
export const GENERIC_FAILURE_MESSAGE = "Something went wrong. Try again."

/** The record changed since the screen loaded (a version conflict). */
export const CHANGED_ELSEWHERE_MESSAGE =
  "This information changed. Reload and try again."
