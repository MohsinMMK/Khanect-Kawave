import { apiRequest } from "./http"

/*
 * Saved database views (docs/api.md "Saved views"). A set is the whole
 * ordered list of views for one register. Everyone reads and saves their
 * own; the owner alone saves the views shared with the shop. Saving
 * replaces the set; each save names the version it replaces, and a save
 * over a newer version is refused (409 `conflict`) instead of losing it.
 */

export type ViewSetScope = "personal" | "shared"

/** One register's set as the server keeps it. */
export type ViewSet = {
  views: unknown
  version: number
}

export type ViewSets = {
  /** The signed-in person's own views, by register. */
  personal: Record<string, ViewSet>
  /** The views the owner shares with the shop, by register. */
  shared: Record<string, ViewSet>
  /** Whether this person may change the shared views. */
  can_share: boolean
}

/** The server's limits on one set, mirrored before saving. */
export const VIEW_SET_MAX_VIEWS = 30
export const VIEW_NAME_MAX_CHARS = 60
export const VIEW_ID_MAX_CHARS = 64
export const VIEW_SET_MAX_BYTES = 256 * 1024

export function fetchViewSets() {
  return apiRequest<ViewSets>("GET", "/api/database-views")
}

/**
 * Replaces one set; an empty list forgets it. `expectedVersion` is the
 * version this browser last read or saved, null when no set exists yet.
 * `keepalive` lets the save finish while the tab is being left.
 */
export function saveViewSet(
  register: string,
  scope: ViewSetScope,
  views: readonly unknown[],
  expectedVersion: number | null,
  options: { keepalive?: boolean } = {}
) {
  return apiRequest<{ version: number }>("PUT", "/api/database-views", {
    body: { register, scope, views, expected_version: expectedVersion },
    keepalive: options.keepalive,
  })
}
