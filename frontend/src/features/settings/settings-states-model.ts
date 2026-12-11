import { ApiRequestError } from "@/lib/http"

/** The server has no such route yet (a 404 on the page's own endpoint). */
export function isNotYetAvailable(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404
}

/** The person may not read this page's data. */
export function isForbidden(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 403
}

/**
 * Query options for a page's own data: a missing route or a refusal is an
 * answer, not a blip, so it is not retried.
 */
export function settingsDataRetry(failureCount: number, error: unknown) {
  if (isNotYetAvailable(error) || isForbidden(error)) return false
  return failureCount < 2
}
