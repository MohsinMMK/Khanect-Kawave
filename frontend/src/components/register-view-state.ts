import { useCallback, useState } from "react"
import type { IconSvgElement } from "@hugeicons/react"

/**
 * State behind the shared register controls (register-view-controls.tsx):
 * the browser-kept tab and column choices and the sort value helpers.
 */

export type RegisterViewDefinition<V extends string> = {
  value: V
  label: string
  /** One line in the + View picker. */
  description: string
  icon: IconSvgElement
}

export type RegisterSortValue<K extends string> = `${K}_${"asc" | "desc"}`

function readStoredList<T extends string>(
  storageKey: string,
  known: readonly T[]
): T[] | null {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    return known.filter((value) => parsed.includes(value))
  } catch {
    return null
  }
}

function writeStoredList(storageKey: string, values: readonly string[]) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(values))
  } catch {
    // Storage can be unavailable (private window); the choice still applies.
  }
}

/**
 * The viewer's own set of register tabs, kept in this browser only. Tabs
 * keep picker order; at least one always stays.
 */
export function useRegisterTabs<V extends string>(
  storageKey: string,
  views: readonly RegisterViewDefinition<V>[],
  defaults: readonly V[]
) {
  const order = views.map((item) => item.value)
  const [tabs, setTabs] = useState<V[]>(() => {
    const stored = readStoredList(storageKey, order)
    return stored?.length ? stored : [...defaults]
  })
  const update = useCallback(
    (next: V[]) => {
      const ordered = views
        .map((item) => item.value)
        .filter((value) => next.includes(value))
      if (!ordered.length) return
      writeStoredList(storageKey, ordered)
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

/** List columns this viewer hid in the Display menu, kept in this browser. */
export function useHiddenColumns<C extends string>(
  storageKey: string,
  columns: readonly { id: C }[]
) {
  const [hidden, setHidden] = useState<C[]>(
    () =>
      readStoredList(
        storageKey,
        columns.map((column) => column.id)
      ) ?? []
  )
  const toggle = useCallback(
    (column: C, shown: boolean) => {
      setHidden((current) => {
        const next = shown
          ? current.filter((id) => id !== column)
          : [...current, column]
        writeStoredList(storageKey, next)
        return next
      })
    },
    [storageKey]
  )
  return [hidden, toggle] as const
}

/** Sort names a register offers, with each key's direction names. */
export type RegisterSortOptions<K extends string> = {
  keys: readonly K[]
  labels: Record<K, string>
  /** Direction names per key, ascending first. */
  directions: Record<K, readonly [string, string]>
  /** Keys that start newest or largest first when picked; others ascend. */
  descendingFirst: readonly K[]
}

export function registerSortLabel<K extends string>(
  sort: RegisterSortValue<K>,
  options: RegisterSortOptions<K>
): string {
  const [key, direction] = splitRegisterSort(sort)
  return `${options.labels[key]}, ${options.directions[key][direction === "asc" ? 0 : 1].toLocaleLowerCase()}`
}

export function splitRegisterSort<K extends string>(
  sort: RegisterSortValue<K>
): [K, "asc" | "desc"] {
  const index = sort.lastIndexOf("_")
  return [sort.slice(0, index) as K, sort.slice(index + 1) as "asc" | "desc"]
}

/** The order a register starts in when this key is picked. */
export function startingRegisterSort<K extends string>(
  key: K,
  options: RegisterSortOptions<K>
): RegisterSortValue<K> {
  return `${key}_${options.descendingFirst.includes(key) ? "desc" : "asc"}`
}

/**
 * A clicked column heading: the sorted column flips its direction, another
 * column starts the way the Display menu does.
 */
export function nextRegisterSort<K extends string>(
  current: RegisterSortValue<K>,
  key: K,
  options: RegisterSortOptions<K>
): RegisterSortValue<K> {
  const [currentKey, direction] = splitRegisterSort(current)
  if (currentKey === key)
    return `${key}_${direction === "asc" ? "desc" : "asc"}`
  return startingRegisterSort(key, options)
}

/** The register order as `RecordsTable` reads it. */
export function registerTableSort<K extends string>(
  sort: RegisterSortValue<K>
) {
  const [key, direction] = splitRegisterSort(sort)
  return { key: key as string, direction }
}
