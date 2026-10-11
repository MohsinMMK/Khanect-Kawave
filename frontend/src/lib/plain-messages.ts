/**
 * Shared plain-language messages. Screens use these instead of repeating
 * near-identical wording, so staff see one sentence for the same situation.
 */

/**
 * Shown when a save may or may not have worked, for example when the
 * connection dropped after the request left. Trying again is always safe
 * because the retry resends the same request, which is never applied twice.
 */
export const UNCERTAIN_OUTCOME_MESSAGE =
  "We couldn't confirm this was saved. Try again — it won't be saved twice."

/**
 * Shown when a send (email, reminder, quote) may or may not have worked and
 * the retry resends the identical request, which the server replays instead
 * of sending again. Use it only where that replay is guaranteed.
 */
export const UNCERTAIN_SEND_MESSAGE =
  "We couldn't confirm this was sent. Try again — it won't be sent twice."

/**
 * Shown when a send may or may not have worked and trying again would be a
 * new request that could send a second time.
 */
export const UNCERTAIN_SEND_CHECK_MESSAGE =
  "We couldn't confirm this was sent. Check before sending again."

/** Shown when preparing or downloading a PDF did not finish. */
export const PDF_NOT_READY_MESSAGE = "We couldn't prepare the PDF. Try again."

/** Generic failure when the server gave no readable reason. */
export const GENERIC_FAILURE_MESSAGE = "Something went wrong. Try again."

/** The record changed since the screen loaded (a version conflict). */
export const CHANGED_ELSEWHERE_MESSAGE =
  "This information changed. Reload and try again."
