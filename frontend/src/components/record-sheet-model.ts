import { useState } from "react"

import type { RegisterPickerWords } from "@/components/register-view-tabs"
import { buttonVariants } from "@/components/ui/button"
import { useIsMobile } from "@/hooks/use-mobile"

/**
 * The record sheet's shared non-component parts: the action chip class, the
 * + Action picker words and the Drawer / Full page layout choice. The
 * components that use them live in `record-sheet-parts.tsx`.
 */

/** Class for an action chip rendered as a link (`<Link>` or `<a>`). */
export const ACTION_CHIP_CLASS = buttonVariants({
  variant: "view-chip",
  size: "view-chip",
})

/** The words for a record header's + Action picker. */
export const ACTION_PICKER_WORDS: RegisterPickerWords = {
  button: "Action",
  buttonLabel: "Add or remove actions",
  title: "Actions",
  find: "Find an action",
  open: (label) => `${label}, shown`,
  add: (label) => `Add ${label} action`,
  remove: (label) => `Remove ${label} action`,
  removeHint: "Remove action",
  keepOne: "Keep at least one action",
  noMatch: "No action matches.",
}

/** A record sheet beside the register, or the full width of the screen. */
export type SheetLayout = "drawer" | "page"

function readLayout(storageKey: string): SheetLayout {
  try {
    return window.localStorage.getItem(storageKey) === "page"
      ? "page"
      : "drawer"
  } catch {
    return "drawer"
  }
}

/**
 * The viewer's Drawer or Full page choice for one kind of record sheet,
 * kept in this browser. Phones get the drawer, so `fullPage` is false there
 * and the menu is hidden (`showMenu`), unless the record has a real full
 * page (`onPhones`).
 */
export function useSheetLayout(
  storageKey: string,
  { onPhones = false }: { onPhones?: boolean } = {}
) {
  const isMobile = useIsMobile()
  const [layout, setLayoutState] = useState<SheetLayout>(() =>
    readLayout(storageKey)
  )
  function setLayout(next: SheetLayout) {
    setLayoutState(next)
    try {
      window.localStorage.setItem(storageKey, next)
    } catch {
      // Private windows may refuse storage; the choice lasts this visit only.
    }
  }
  return {
    layout,
    setLayout,
    fullPage: layout === "page" && (onPhones || !isMobile),
    showMenu: onPhones || !isMobile,
  }
}

/** One record kind's layout choice, read once and handed to its sheet. */
export type SheetLayoutChoice = ReturnType<typeof useSheetLayout>

/**
 * A sheet opened over another record (an invoice over its customer): always
 * the drawer, so closing it comes back to that record.
 */
export const DRAWER_ONLY_LAYOUT: SheetLayoutChoice = {
  layout: "drawer",
  setLayout: () => {},
  fullPage: false,
  showMenu: false,
}
