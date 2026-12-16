import { ApiRequestError, apiRequest } from "@/lib/http"

import type {
  ConsoleOperator,
  ConsoleSupportShow,
  ConsoleTrendDays,
} from "./console-api"
import type { ConsoleActivityFilter } from "./console-route-search"

/**
 * What the Console routes check before anything else loads: the operator and
 * how a failed read answers. The rest of the API stays in `console-api`, which
 * re-exports these.
 */

/**
 * The Console endpoints answer 404 without a live Console session, so a 404
 * on a reread means the session ended (signed out elsewhere, idle too long).
 * Retrying cannot help: polling stops and `me` is reread.
 */
export function consoleGone(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404
}

export const consoleKeys = {
  me: ["console", "me"] as const,
  security: ["console", "security"] as const,
  summary: ["console", "summary"] as const,
  shops: ["console", "shops"] as const,
  shop: (businessId: string) => ["console", "shops", businessId] as const,
  notes: (businessId: string) =>
    ["console", "shops", businessId, "notes"] as const,
  /** Under the shop's key, so a change to the shop rereads it. */
  shopAi: (businessId: string) =>
    ["console", "shops", businessId, "ai"] as const,
  plans: ["console", "plans"] as const,
  ai: ["console", "ai"] as const,
  /** Every Overview range, for invalidation. */
  overviewAll: ["console", "overview"] as const,
  overview: (days: ConsoleTrendDays) => ["console", "overview", days] as const,
  activity: (filter: ConsoleActivityFilter) =>
    ["console", "activity", filter] as const,
  operators: ["console", "operators"] as const,
  signIns: ["console", "sign-ins"] as const,
  email: ["console", "email"] as const,
  system: ["console", "system"] as const,
  settings: ["console", "settings"] as const,
  announcements: ["console", "announcements"] as const,
  team: ["console", "team"] as const,
  /** Every Support list, for invalidation. */
  supportAll: ["console", "support"] as const,
  support: (show: ConsoleSupportShow) => ["console", "support", show] as const,
}

/** The signed-in operator; 401 without a Console session. */
export const fetchConsoleMe = (signal?: AbortSignal) =>
  apiRequest<{ operator: ConsoleOperator }>("GET", "/api/console/auth/me", {
    signal,
  }).then((result) => result.operator)

/** No Console session: the sign-in page shows. */
export function consoleSignedOut(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 401
}
