/**
 * Whether a register's records show as a Table or a List, kept in this
 * browser only, one choice per page. When storage is unavailable the choice
 * lasts until the page reloads.
 */
import { createContext, useCallback, useSyncExternalStore } from "react"

export type RegisterLayout = "table" | "list"

/** What `RecordsTable` follows; outside a register it stays a table. */
export const RegisterLayoutContext = createContext<RegisterLayout>("table")

const STORAGE_PREFIX = "kawave.register-layout."
const chosen = new Map<string, RegisterLayout>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function pageKey() {
  return STORAGE_PREFIX + (window.location.pathname.split("/")[1] ?? "")
}

function read(key: string): RegisterLayout {
  const known = chosen.get(key)
  if (known) return known
  try {
    return window.localStorage.getItem(key) === "list" ? "list" : "table"
  } catch {
    return "table"
  }
}

/** The layout chosen for this page. */
export function useStoredRegisterLayout(): RegisterLayout {
  return useSyncExternalStore(subscribe, () => read(pageKey()))
}

/** The layout chosen for this page, and the way to change it. */
export function useRegisterLayoutChoice(): [
  RegisterLayout,
  (next: RegisterLayout) => void,
] {
  const layout = useStoredRegisterLayout()
  const choose = useCallback((next: RegisterLayout) => {
    const key = pageKey()
    chosen.set(key, next)
    try {
      window.localStorage.setItem(key, next)
    } catch {
      // The choice still holds in memory.
    }
    listeners.forEach((listener) => listener())
  }, [])
  return [layout, choose]
}
