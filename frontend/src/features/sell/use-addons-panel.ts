import { useCallback, useEffect, useRef, useState } from "react"

import type { PosQuickKey, OptionGroup } from "@/lib/types"

import type { AddonDraft, CartLineOption } from "./item-options"
import { cartLineId } from "./sale-lines"

/**
 * An open add-on panel (owner decision, 4 Dec 2026): under a card's row, at
 * the top of the page for a quick key or the item form, or inside a cart
 * line to change its add-ons. Only one is open; `cancel` settles whoever is
 * waiting for it, `confirm` adds.
 */
export type AddonsOpen = {
  token: number
  place: "card" | "page" | "line"
  productId: string
  /** The card whose panel is open: a product's id, or a key's card id. */
  cardId?: string
  /** The cart line a line's panel changes. */
  lineKey?: string
  /** Why the line's last save was refused. */
  message?: string | null
  title: string
  basePrice: string | null
  groups: OptionGroup[]
  draft: AddonDraft
  withQuantity: boolean
  confirm: (options: CartLineOption[], quantity: string) => void
  cancel: () => void
  /**
   * A key the panel adds: tapped again on Add, so the add reads the customer
   * and the cart as they are then, not as they were when the panel opened.
   */
  quickKey?: PosQuickKey
  /** Whether the panel has taken focus since it opened. */
  focused: boolean
}

/**
 * The one open add-on panel on the Sell page and the moves that open, close
 * and change it. The ref holds the panel as it is now, for handlers that run
 * after an await; leaving Sell answers a waiting form with a cancel.
 */
export function useAddonsPanel() {
  const [addons, setAddons] = useState<AddonsOpen | null>(null)
  const addonsRef = useRef<AddonsOpen | null>(null)
  const addonsToken = useRef(0)
  /** The open panel has taken focus, so drawn again it does not. */
  const markAddonsFocused = useCallback(() => {
    const current = addonsRef.current
    if (!current || current.focused) return
    const next = { ...current, focused: true }
    addonsRef.current = next
    setAddons(next)
  }, [])
  /**
   * Opens a panel (closing any other, whose waiter hears a cancel) or with
   * null closes the open one. `settled` closes without a cancel, after an
   * add.
   */
  function showAddons(
    next: Omit<AddonsOpen, "token" | "focused"> | null,
    settled = false
  ) {
    const previous = addonsRef.current
    addonsToken.current += 1
    const opened = next
      ? { ...next, token: addonsToken.current, focused: false }
      : null
    addonsRef.current = opened
    setAddons(opened)
    if (previous && !settled) previous.cancel()
    // Closing a card's or line's panel puts the keyboard back on its
    // chevron, unless something else (another panel, the cart) has taken it
    // meanwhile.
    const toggle =
      previous?.place === "card"
        ? `sell-addons-toggle-${previous.cardId}`
        : previous?.place === "line"
          ? `sell-line-addons-toggle-${previous.lineKey}`
          : null
    if (!next && toggle)
      requestAnimationFrame(() => {
        const active = document.activeElement
        if (active && active !== document.body && active.isConnected) return
        const chevron = document.getElementById(toggle)
        // A closed cart line hides its rows: its own button takes over.
        const target = chevron?.closest("[hidden]")
          ? document.getElementById(cartLineId(previous?.lineKey ?? ""))
          : chevron
        target?.focus({ preventScroll: true })
      })
  }
  function changeAddonDraft(draft: AddonDraft) {
    const current = addonsRef.current
    if (!current) return
    const next = { ...current, draft, message: null }
    addonsRef.current = next
    setAddons(next)
  }
  // Leaving Sell answers a waiting form with a cancel.
  useEffect(() => () => addonsRef.current?.cancel(), [])

  return {
    addons,
    setAddons,
    addonsRef,
    markAddonsFocused,
    showAddons,
    changeAddonDraft,
  }
}
