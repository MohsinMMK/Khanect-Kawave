import { useCallback, useState } from "react"

/** The viewer's saved actions, or null before they first choose. */
function readStoredActions<A extends string>(
  storageKey: string,
  actions: readonly { value: A }[]
): A[] | null {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    const shown = actions
      .map((action) => action.value)
      .filter((value) => parsed.includes(value))
    return shown.length ? shown : null
  } catch {
    return null
  }
}

/**
 * The viewer's own set of record action chips, kept in this browser only
 * under `storageKey`. Chips keep picker order; at least one always stays.
 * Until the viewer first chooses (`chosen`), the chips are `defaults`.
 */
export function useRecordActions<A extends string>(
  storageKey: string,
  actions: readonly { value: A }[],
  defaults: readonly A[]
) {
  const [stored, setStored] = useState<A[] | null>(() =>
    readStoredActions(storageKey, actions)
  )
  const shown: readonly A[] = stored ?? defaults
  const replace = useCallback(
    (next: readonly A[]) => {
      const ordered = actions
        .map((action) => action.value)
        .filter((value) => next.includes(value))
      if (!ordered.length) return
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(ordered))
      } catch {
        // Storage can be unavailable (private window); the chips still work.
      }
      setStored(ordered)
    },
    [storageKey, actions]
  )
  return { shown, chosen: stored !== null, replace }
}
