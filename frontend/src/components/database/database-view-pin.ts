import { useCallback, useMemo } from "react"

import { useNavMemory } from "@/components/nav-memory"
import { useNavPinActions } from "@/components/nav-pin-actions"
import { useOptionalAuthUser } from "@/lib/auth"
import { SAVED_VIEW_PARAM } from "@/lib/route-search"

/*
 * Pinning a register's saved view to the sidebar (9 Dec 2026). A pin is an
 * address, `<register path>?savedView=<view id>`, so opening it lands on the
 * register with that view selected. The register handles the key once
 * (`use-database-register-page.ts`) and drops it, so a pin is never "the
 * current page" and Recent never records it.
 */

/** What a register offers to pin: the open view, as the sidebar shows it. */
export type DatabaseViewPin = {
  /** `<register path>?savedView=<id>`, with the keys that choose the register. */
  href: string
  /** "Overdue invoices": the view's name and the register's noun. */
  label: string
}

/**
 * The address of a pinned view. `keep` holds the URL fields that choose
 * the register on a page that hosts several (`view=expenses`), so the pin
 * opens the right one.
 */
export function viewPinHref(
  pathname: string,
  viewId: string,
  keep: Readonly<Record<string, unknown>> = {}
): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(keep)) {
    if (key === SAVED_VIEW_PARAM) continue
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    )
      query.set(key, String(value))
  }
  query.set(SAVED_VIEW_PARAM, viewId)
  return `${pathname}?${query.toString()}`
}

/**
 * The name a view pin shows, in plain words: the view's name and the
 * register's plural noun in lower case ("Overdue invoices"); the register's
 * name alone for "All"; the view's name alone when it already says the
 * noun ("All invoices", "Returns").
 */
export function viewPinLabel(viewName: string, registerLabel: string): string {
  const name = viewName.trim()
  const register = registerLabel.trim()
  if (!register) return name
  if (!name || name.toLowerCase() === "all") return register
  if (name.toLowerCase().includes(register.toLowerCase())) return name
  return `${name} ${register.toLowerCase()}`
}

/**
 * The open register's path, read when the page renders: the address bar,
 * which is the app's history (no router is needed, so a register shown
 * outside one still pins).
 */
export function useRegisterPathname(): string {
  return window.location.pathname
}

/**
 * The view menu's Pin to sidebar / Unpin from sidebar. `available` is false
 * with no signed-in shop person, since there is no sidebar to pin to. A full
 * Pinned list says so, and unpinning offers Undo, as everywhere else.
 */
export function useViewPin(pin: DatabaseViewPin | null): {
  available: boolean
  pinned: boolean
  toggle: () => void
} {
  const user = useOptionalAuthUser()
  const { isPinned } = useNavMemory()
  const pins = useNavPinActions()
  const href = pin?.href ?? null
  const label = pin?.label ?? ""
  const toggle = useCallback(() => {
    if (!href) return
    pins.toggle({ href, label, kind: "view" }, { announce: true })
  }, [href, label, pins])
  return useMemo(
    () => ({
      available: Boolean(user && href),
      pinned: href ? isPinned(href) : false,
      toggle,
    }),
    [href, isPinned, toggle, user]
  )
}
