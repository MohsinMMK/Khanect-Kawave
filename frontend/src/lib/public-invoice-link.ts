import { fetchPublicInvoice } from "./api"
import type { PublicInvoice } from "./types"

/**
 * Public invoice link tokens (`/i/{business}/{invoice}#token=…`). The token
 * arrives in the URL fragment so it never reaches a server log or referrer;
 * it is removed from browser history on first read and kept in memory only,
 * keyed by path, so a StrictMode re-render or a Retry can still use it.
 */
const tokens = new Map<string, string>()

const TOKEN_PATTERN = /^[A-Za-z0-9_.-]+$/

export function captureInvoiceToken(): string | null {
  const path = window.location.pathname
  if (window.location.hash) {
    const value = new URLSearchParams(window.location.hash.slice(1)).get(
      "token"
    )
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search
    )
    tokens.delete(path)
    if (value && value.length <= 2048 && TOKEN_PATTERN.test(value))
      tokens.set(path, value)
  }
  return tokens.get(path) ?? null
}

export function clearInvoiceToken() {
  tokens.delete(window.location.pathname)
}

const pendingViews = new Map<string, Promise<PublicInvoice>>()

/** Memory-only in-flight dedupe so StrictMode does not count two views. */
export function loadPublicInvoiceOnce(
  business: string,
  id: string,
  token: string
): Promise<PublicInvoice> {
  const key = `${business}:${id}:${token}`
  const existing = pendingViews.get(key)
  if (existing) return existing
  const request = fetchPublicInvoice(business, id, token)
  pendingViews.set(key, request)
  void request.finally(() => pendingViews.delete(key)).catch(() => undefined)
  return request
}
