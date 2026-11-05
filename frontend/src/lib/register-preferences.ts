/**
 * Per-viewer register preferences kept in this browser only: which view
 * tabs a register shows, which optional List columns are hidden and the
 * order of the columns, and the rows per page. They are conveniences; when storage is unavailable
 * the defaults apply.
 */
import { useCallback, useState } from "react"

import type { RegisterViewDefinition } from "@/components/register-view-tabs"

/** The viewer's saved tabs, or null before they first choose. */
function readStoredTabs<V extends string>(
  storageKey: string,
  views: readonly RegisterViewDefinition<V>[]
): V[] | null {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    const tabs = views
      .map((item) => item.value)
      .filter((value) => parsed.includes(value))
    return tabs.length ? tabs : null
  } catch {
    return null
  }
}

/**
 * The viewer's own set of register tabs, kept in this browser only under
 * `storageKey`. Tabs keep picker order; at least one always stays. Until
 * the viewer first chooses (`chosen`), the tabs are `defaults`.
 */
export function useRegisterTabs<V extends string>(
  storageKey: string,
  views: readonly RegisterViewDefinition<V>[],
  defaults: readonly V[]
) {
  const [stored, setStored] = useState<V[] | null>(() =>
    readStoredTabs(storageKey, views)
  )
  const tabs: readonly V[] = stored ?? defaults
  const replace = useCallback(
    (next: readonly V[]) => {
      const ordered = views
        .map((item) => item.value)
        .filter((value) => next.includes(value))
      if (!ordered.length) return
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(ordered))
      } catch {
        // Storage can be unavailable (private window); the tabs still work.
      }
      setStored(ordered)
    },
    [storageKey, views]
  )
  const add = useCallback(
    (view: V) => replace([...tabs, view]),
    [tabs, replace]
  )
  const remove = useCallback(
    (view: V) => replace(tabs.filter((value) => value !== view)),
    [tabs, replace]
  )
  return { tabs, chosen: stored !== null, add, remove, replace }
}

function readHidden<C extends string>(
  storageKey: string,
  ids: readonly C[],
  defaults: readonly C[]
): C[] {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return [...defaults]
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? ids.filter((id) => parsed.includes(id))
      : [...defaults]
  } catch {
    return [...defaults]
  }
}

/**
 * Optional List columns the viewer hid, kept in this browser only under
 * `storageKey`; `defaults` are hidden until the viewer first chooses.
 * Unknown ids from older versions are dropped.
 */
export function useStoredHiddenColumns<C extends string>(
  storageKey: string,
  ids: readonly C[],
  defaults: readonly C[] = []
) {
  const [hidden, setHidden] = useState<C[]>(() =>
    readHidden(storageKey, ids, defaults)
  )
  const toggle = useCallback(
    (column: C, shown: boolean) => {
      setHidden((previous) => {
        const next = shown
          ? previous.filter((id) => id !== column)
          : ids.filter((id) => id === column || previous.includes(id))
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next))
        } catch {
          // Storage can be unavailable (private window); the choice still applies.
        }
        return next
      })
    },
    [ids, storageKey]
  )
  return { hidden, toggle }
}

function readOrder<C extends string>(
  storageKey: string,
  ids: readonly C[]
): C[] {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return [...ids]
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...ids]
    const known = parsed.filter(
      (id, index): id is C =>
        ids.includes(id as C) && parsed.indexOf(id) === index
    )
    // Columns added since the order was saved go at the end.
    const added = ids.filter((id) => !known.includes(id))
    return [...known, ...added]
  } catch {
    return [...ids]
  }
}

/**
 * The viewer's order of a register's List columns, kept in this browser
 * only under `storageKey`. `move` swaps a column with its nearest shown
 * neighbour, so a hidden column never swallows the step.
 */
export function useStoredColumnOrder<C extends string>(
  storageKey: string,
  ids: readonly C[]
) {
  const [order, setOrder] = useState<C[]>(() => readOrder(storageKey, ids))
  const move = useCallback(
    (column: C, offset: -1 | 1, shown: readonly C[]) => {
      setOrder((previous) => {
        const visible = previous.filter((id) => shown.includes(id))
        const neighbour = visible[visible.indexOf(column) + offset]
        if (!neighbour || !visible.includes(column)) return previous
        const next = previous.map((id) =>
          id === column ? neighbour : id === neighbour ? column : id
        )
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next))
        } catch {
          // Storage can be unavailable (private window); the order still applies.
        }
        return next
      })
    },
    [storageKey]
  )
  return { order, move }
}

/** A register's rows per page: a fixed count, or the rows that fit the page. */
export type PageSizeChoice = number | "fit"

/** The fixed page sizes a viewer can pick, beside Fit. */
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const

function readPageSize(
  storageKey: string,
  fallback: PageSizeChoice
): PageSizeChoice {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (raw === null) return fallback
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === "number" &&
      (PAGE_SIZE_OPTIONS as readonly number[]).includes(parsed)
      ? parsed
      : fallback
  } catch {
    return fallback
  }
}

/**
 * The viewer's rows per page for one register, kept in this browser only
 * under `storageKey` (for example "kawave.customers.page-size"). Fit, the
 * default, fills the page; an unknown stored value reads as `fallback`.
 */
export function useStoredPageSize(
  storageKey: string,
  fallback: PageSizeChoice = "fit"
) {
  const [stored, setStored] = useState<{
    key: string
    choice: PageSizeChoice
  }>(() => ({ key: storageKey, choice: readPageSize(storageKey, fallback) }))
  // A register that serves another key (a tab) reads that key's choice.
  const current =
    stored.key === storageKey
      ? stored
      : { key: storageKey, choice: readPageSize(storageKey, fallback) }
  if (current !== stored) setStored(current)
  const choose = useCallback(
    (next: PageSizeChoice) => {
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next))
      } catch {
        // Storage can be unavailable (private window); the choice still applies.
      }
      setStored({ key: storageKey, choice: next })
    },
    [storageKey]
  )
  return { choice: current.choice, choose }
}
