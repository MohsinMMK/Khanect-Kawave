import { useCallback, useMemo } from "react"

import {
  NAV_MEMORY_HIDDEN_MAX,
  NAV_MEMORY_HIDDEN_ROWS_MAX,
  NAV_MEMORY_PINNED_MAX,
  useNavMemory,
  type NavMemoryEntry,
  type PinResult,
} from "@/components/nav-memory"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"

/**
 * One toast for the sidebar's own changes, so a run of unpins or moves
 * replaces itself instead of stacking, and Undo always undoes the latest.
 */
export const NAV_MEMORY_TOAST = "nav-memory"

/** Says what changed, with Undo; a later change replaces it. */
export function showUndoToast(
  message: string,
  onUndo: () => void,
  t: Translate
): void {
  toast(message, {
    id: NAV_MEMORY_TOAST,
    action: { label: t("shell.undo"), onClick: onUndo },
  })
}

/** The name a pin shows: the person's own, else the record's. */
export function pinLabel(entry: NavMemoryEntry): string {
  return entry.customLabel ?? entry.label
}

/**
 * Pinning and unpinning as every surface does it (9 Dec 2026): a full list
 * says so instead of doing nothing, and unpinning or reordering offers Undo.
 */
export function useNavPinActions(): {
  /** Pins, or explains a full list; `announce` also confirms a new pin. */
  pin: (entry: NavMemoryEntry, options?: { announce?: boolean }) => PinResult
  /** Unpins with Undo; `label` names a page in the current language. */
  unpin: (href: string, label?: string) => void
  toggle: (entry: NavMemoryEntry, options?: { announce?: boolean }) => void
  /** Reorders the given pins among their places, with Undo. */
  order: (hrefs: readonly string[]) => void
} {
  const memory = useNavMemory()
  const t = useT()
  const { pinned, isPinned } = memory
  const { pin: pinEntry, unpin: unpinEntry, restorePin, orderPins } = memory

  const pin = useCallback(
    (entry: NavMemoryEntry, options?: { announce?: boolean }): PinResult => {
      const result = pinEntry(entry)
      if (result === "full") {
        toast.warning(t("shell.pinFull", { count: NAV_MEMORY_PINNED_MAX }), {
          id: NAV_MEMORY_TOAST,
        })
      } else if (result === "added" && options?.announce) {
        toast.success(t("shell.pinAdded", { label: entry.label }), {
          id: NAV_MEMORY_TOAST,
        })
      }
      return result
    },
    [pinEntry, t]
  )
  const unpin = useCallback(
    (href: string, label?: string) => {
      const index = pinned.findIndex((entry) => entry.href === href)
      const entry = pinned[index]
      if (!entry) return
      unpinEntry(href)
      showUndoToast(
        t("shell.unpinned", { label: label ?? pinLabel(entry) }),
        () => {
          if (!restorePin(entry, index)) {
            toast.warning(
              t("shell.pinFull", { count: NAV_MEMORY_PINNED_MAX }),
              { id: NAV_MEMORY_TOAST }
            )
          }
        },
        t
      )
    },
    [pinned, restorePin, t, unpinEntry]
  )
  const toggle = useCallback(
    (entry: NavMemoryEntry, options?: { announce?: boolean }) => {
      if (isPinned(entry.href)) unpin(entry.href, entry.label)
      else pin(entry, options)
    },
    [isPinned, pin, unpin]
  )
  const order = useCallback(
    (hrefs: readonly string[]) => {
      const before = pinned.map((entry) => entry.href)
      orderPins(hrefs)
      showUndoToast(t("shell.pinMoved"), () => orderPins(before), t)
    },
    [orderPins, pinned, t]
  )
  return useMemo(
    () => ({ pin, unpin, toggle, order }),
    [order, pin, toggle, unpin]
  )
}

/**
 * Hiding rows from the sidebar panel and resetting it, as every surface does
 * it (9 Dec 2026): hiding says so with Undo, and Reset sidebar shows every
 * hidden row and Sell section and opens every folded group, with Undo. Pins,
 * Recent and the phone dock stay as they are.
 */
export function useNavSidebarActions(): {
  /**
   * Hides a row or group (`page:<path>`, `group:<id>`) with Undo, and says
   * whether it did: a full list says so instead, with no Undo.
   */
  hide: (id: string, name: string) => boolean
  /** The same for one of Home's Sell sections. */
  hideSection: (id: string, name: string) => boolean
  show: (id: string) => void
  reset: () => void
} {
  const { setRowHidden, setSellHidden, resetSidebar, restoreSidebar } =
    useNavMemory()
  const t = useT()
  const hide = useCallback(
    (id: string, name: string): boolean => {
      if (!setRowHidden(id, true)) {
        toast.warning(
          t("shell.hideFull", { count: NAV_MEMORY_HIDDEN_ROWS_MAX }),
          { id: NAV_MEMORY_TOAST }
        )
        return false
      }
      showUndoToast(
        t("shell.rowHidden", { name }),
        () => setRowHidden(id, false),
        t
      )
      return true
    },
    [setRowHidden, t]
  )
  const hideSection = useCallback(
    (id: string, name: string): boolean => {
      if (!setSellHidden(id, true)) {
        toast.warning(t("shell.hideFull", { count: NAV_MEMORY_HIDDEN_MAX }), {
          id: NAV_MEMORY_TOAST,
        })
        return false
      }
      showUndoToast(
        t("shell.sellSectionHidden", { section: name }),
        () => setSellHidden(id, false),
        t
      )
      return true
    },
    [setSellHidden, t]
  )
  const show = useCallback(
    (id: string) => setRowHidden(id, false),
    [setRowHidden]
  )
  const reset = useCallback(() => {
    const snapshot = resetSidebar()
    const cleared =
      snapshot.hiddenSell.length +
        snapshot.hiddenRows.length +
        snapshot.closedGroups.length >
      0
    if (!cleared) {
      toast(t("shell.sidebarReset"), { id: NAV_MEMORY_TOAST })
      return
    }
    showUndoToast(t("shell.sidebarReset"), () => restoreSidebar(snapshot), t)
  }, [restoreSidebar, resetSidebar, t])
  return useMemo(
    () => ({ hide, hideSection, show, reset }),
    [hide, hideSection, reset, show]
  )
}
