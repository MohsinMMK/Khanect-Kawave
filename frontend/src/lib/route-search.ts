/**
 * Hand validation helpers for route search params. Defaults stay out of the
 * URL, so an empty or unknown value reads as `undefined`.
 */
import { useEffect, useRef } from "react"

import { parseDateOnly } from "@/lib/date-only"

const ALL_DIGITS = /^-?\d+$/

/**
 * One address value as the router's default reads it (JSON), except that a
 * whole number too long to hold exactly, such as an 18-digit serial or a
 * long phone number, stays the text that was typed.
 */
export function parseSearchValue(value: string): unknown {
  const parsed: unknown = JSON.parse(value)
  return typeof parsed === "number" &&
    !Number.isSafeInteger(parsed) &&
    ALL_DIGITS.test(value.trim())
    ? value.trim()
    : parsed
}

/**
 * A non-blank string, otherwise undefined. A typed or pasted address such as
 * `?q=356789012345678` arrives as a number, so a finite number reads back as
 * its digits (an IMEI or a phone number search); a longer one arrives as
 * text already (`parseRouteSearch`).
 */
export function optionalSearchText(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return typeof value === "string" && value.trim() ? value : undefined
}

/** One of `allowed`, otherwise undefined. */
export function optionalSearchChoice<T extends string>(
  value: unknown,
  allowed: readonly T[]
): T | undefined {
  return typeof value === "string" &&
    (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined
}

/**
 * The `allowed` values named in a comma list such as `overdue,paid`, in
 * `allowed` order; unknown parts are dropped. Empty means no filter.
 */
export function searchList<T extends string>(
  value: unknown,
  allowed: readonly T[]
): T[] {
  if (typeof value !== "string") return []
  const chosen = new Set(value.split(",").map((part) => part.trim()))
  return allowed.filter((item) => chosen.has(item))
}

/** The canonical comma list for chosen values; undefined for none. */
export function searchListValue<T extends string>(
  list: readonly T[],
  allowed: readonly T[]
): string | undefined {
  const ordered = allowed.filter((item) => list.includes(item))
  return ordered.length ? ordered.join(",") : undefined
}

/** A comma list of `allowed` values in canonical order, otherwise undefined. */
export function optionalSearchList<T extends string>(
  value: unknown,
  allowed: readonly T[]
): string | undefined {
  return searchListValue(searchList(value, allowed), allowed)
}

/** A real calendar day as `YYYY-MM-DD`, otherwise undefined. */
export function optionalSearchDate(value: unknown): string | undefined {
  return typeof value === "string" && parseDateOnly(value) ? value : undefined
}

/**
 * The one-shot address key a sidebar pin of a saved view carries
 * (`/invoices?savedView=<id>`, 9 Dec 2026). A register opens that view once
 * and drops the key (`use-database-register-page.ts`).
 */
export const SAVED_VIEW_PARAM = "savedView"

export type SavedViewSearch = { [SAVED_VIEW_PARAM]?: string }

/**
 * Names `savedView` in a register route's search, so the page reads it as a
 * clean string (a blank, an object or a number is normalised). The router
 * hands unnamed keys on unless its `search.strict` is on, and then drops
 * them; naming the key keeps a pin working either way. Wrap each route whose
 * page is a database register: `validateSearch: withSavedView(validateX)`.
 * A route that builds its own search type names the key in it instead
 * (`/catalog`: `CatalogFilters.savedView`).
 */
export function withSavedView<S extends object>(
  validate: (search: Record<string, unknown>) => S
): (search: Record<string, unknown>) => S & SavedViewSearch {
  return (search) => ({
    ...validate(search),
    [SAVED_VIEW_PARAM]: optionalSearchText(search[SAVED_VIEW_PARAM]),
  })
}

/** The highest page number the address may carry (a typed `?page=1e21` is dropped). */
const MAX_SEARCH_PAGE = 1_000_000

/**
 * A register page number from 2 up to `MAX_SEARCH_PAGE`, otherwise
 * undefined (page 1 is the default and stays out of the URL).
 */
export function optionalSearchPage(value: unknown): number | undefined {
  const page = typeof value === "string" ? Number(value) : value
  return typeof page === "number" &&
    Number.isSafeInteger(page) &&
    page > 1 &&
    page <= MAX_SEARCH_PAGE
    ? page
    : undefined
}

/**
 * Merges search patches written in the same task (for example Clear filters
 * resetting search, type and stage) into one history-replacing navigation.
 */
export function useBatchedSearchPatch<T extends object>(
  apply: (patch: Partial<T>) => void
): (patch: Partial<T>) => void {
  const pending = useRef<Partial<T> | null>(null)
  const latestApply = useRef(apply)
  useEffect(() => {
    latestApply.current = apply
  })
  return (patch) => {
    if (pending.current) {
      Object.assign(pending.current, patch)
      return
    }
    pending.current = { ...patch }
    queueMicrotask(() => {
      const merged = pending.current
      pending.current = null
      if (merged) latestApply.current(merged)
    })
  }
}

/**
 * An older register link's `sort=owed_desc` as a column sort (`owed`,
 * largest first), or undefined when it is not `<column>_<asc|desc>`.
 */
export function legacySortParam(
  sort: string | undefined
): { column: string; dir: "asc" | "desc" } | undefined {
  if (!sort) return undefined
  const cut = sort.lastIndexOf("_")
  const dir = sort.slice(cut + 1)
  if (cut <= 0 || (dir !== "asc" && dir !== "desc")) return undefined
  return { column: sort.slice(0, cut), dir }
}
