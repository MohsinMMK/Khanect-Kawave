/**
 * Per-viewer register preferences kept in this browser only: which view
 * tabs a register shows and which optional List columns are hidden. They
 * are conveniences; when storage is unavailable the defaults apply.
 */
import { useCallback, useState } from "react"

import type { RegisterViewDefinition } from "@/components/register-view-tabs"

function readTabs<V extends string>(
  storageKey: string,
  views: readonly RegisterViewDefinition<V>[],
  defaults: readonly V[]
): V[] {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return [...defaults]
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...defaults]
    const tabs = views
      .map((item) => item.value)
      .filter((value) => parsed.includes(value))
    return tabs.length ? tabs : [...defaults]
  } catch {
    return [...defaults]
  }
}

/**
 * The viewer's own set of register tabs, kept in this browser only under
 * `storageKey`. Tabs keep picker order; at least one always stays.
 */
export function useRegisterTabs<V extends string>(
  storageKey: string,
  views: readonly RegisterViewDefinition<V>[],
  defaults: readonly V[]
) {
  const [tabs, setTabs] = useState<V[]>(() =>
    readTabs(storageKey, views, defaults)
  )
  const update = useCallback(
    (next: V[]) => {
      const ordered = views
        .map((item) => item.value)
        .filter((value) => next.includes(value))
      if (!ordered.length) return
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(ordered))
      } catch {
        // Storage can be unavailable (private window); the tabs still work.
      }
      setTabs(ordered)
    },
    [storageKey, views]
  )
  const add = useCallback((view: V) => update([...tabs, view]), [tabs, update])
  const remove = useCallback(
    (view: V) => update(tabs.filter((value) => value !== view)),
    [tabs, update]
  )
  return { tabs, add, remove }
}

function readHidden<C extends string>(
  storageKey: string,
  ids: readonly C[]
): C[] {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? ids.filter((id) => parsed.includes(id)) : []
  } catch {
    return []
  }
}

/**
 * Optional List columns the viewer hid, kept in this browser only under
 * `storageKey`. Unknown ids from older versions are dropped.
 */
export function useStoredHiddenColumns<C extends string>(
  storageKey: string,
  ids: readonly C[]
) {
  const [hidden, setHidden] = useState<C[]>(() => readHidden(storageKey, ids))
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
