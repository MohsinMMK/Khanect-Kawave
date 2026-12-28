import { redirect } from "@tanstack/react-router"

import { CONNECT_PARAMS, type ConnectRequest } from "./connect-request"

/**
 * An app sends the browser to `/connect`, and the person may have to sign in,
 * choose a shop or finish setup before they can answer. What the app asked is
 * kept in this tab for that long, and the first page of the shop hands it
 * back once. Nothing in it is secret, and nothing is allowed by keeping it.
 */
const KEY = "kawave.connect"
const KEPT_FOR_MS = 15 * 60_000

export function rememberConnect(asked: ConnectRequest): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ asked, at: Date.now() }))
  } catch {
    // Without storage the person opens the app's address again.
  }
}

/** What was kept, once: reading it forgets it. */
export function takeConnect(): ConnectRequest | null {
  try {
    const kept = sessionStorage.getItem(KEY)
    if (kept === null) return null
    sessionStorage.removeItem(KEY)
    const { asked, at } = JSON.parse(kept) as { asked: unknown; at: unknown }
    const age = Date.now() - Number(at)
    if (!(age >= 0 && age < KEPT_FOR_MS)) return null
    return connectRequest(asked as Record<string, unknown>)
  } catch {
    return null
  }
}

/** The known names alone, each as the text the app sent. */
export function connectRequest(
  search: Record<string, unknown>
): ConnectRequest {
  const asked: ConnectRequest = {}
  for (const name of CONNECT_PARAMS) {
    const value = search[name]
    if (value === undefined || value === null) continue
    // The router reads `123` or `true` as JSON; the app wants its own text.
    asked[name] = typeof value === "string" ? value : JSON.stringify(value)
  }
  return asked
}

/** Goes back to `/connect` when a sign-in interrupted it. */
export function resumeConnect(preload: boolean): void {
  if (preload) return
  const asked = takeConnect()
  if (asked) throw redirect({ to: "/connect", search: asked, replace: true })
}
