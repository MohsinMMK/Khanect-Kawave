/**
 * Hand validation helpers for route search params. Defaults stay out of the
 * URL, so an empty or unknown value reads as `undefined`.
 */
import { useEffect, useRef } from "react"

import { parseDateOnly } from "@/lib/date-only"

/**
 * A non-blank string, otherwise undefined. A typed or pasted address such as
 * `?q=356789012345678` arrives as a number, so a finite number reads back as
 * its digits (an IMEI or a phone number search).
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

/** A real calendar day as `YYYY-MM-DD`, otherwise undefined. */
export function optionalSearchDate(value: unknown): string | undefined {
  return typeof value === "string" && parseDateOnly(value) ? value : undefined
}

/** The highest page number the address may carry (a typed `?page=1e21` is dropped). */
export const MAX_SEARCH_PAGE = 1_000_000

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

/** The search patch that opens a register page; page 1 stays out of the URL. */
export function pageSearchPatch(page: number): { page: number | undefined } {
  return { page: page > 1 ? page : undefined }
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
