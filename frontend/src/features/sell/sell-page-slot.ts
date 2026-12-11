import { createContext, useCallback, useContext, useState } from "react"

import type { SellCatalogView } from "./sell-catalog"

/**
 * Where the open sale draws itself: the Sell page's body. `undefined` means
 * no `SaleWorkspaceProvider` is above (a test or a lone workspace), so the
 * sale draws in place; `null` means the provider is there but no Sell page is
 * showing, so the draft stays in memory and nothing is drawn.
 */
export const SellPageSlotContext = createContext<
  HTMLElement | null | undefined
>(undefined)

export function useSellPageSlot() {
  return useContext(SellPageSlotContext)
}

/** What Tables asked Sell for: an open order, or a new one at a table. */
export type SellOrderLink = { order: string } | { table: string }

/** What the Sell page tells the provider: where to draw, and who arrived. */
export const SellPageEntryContext = createContext<{
  /** The page's body element, or null when the page leaves. */
  setSlot: (slot: HTMLElement | null) => void
  /**
   * Makes sure a draft is ready for this visit: a fresh one after a completed
   * sale, the replacement or exchange sale, customer or order a link asked for, otherwise the
   * kept cart.
   */
  enterSale: (
    replacementFor?: string,
    customerId?: string,
    order?: SellOrderLink,
    exchange?: string
  ) => void
  /** The page's catalog view and how to change it, or null when it leaves. */
  setCatalog: (catalog: SellCatalogControl | null) => void
} | null>(null)

export function useSellPageEntry() {
  const context = useContext(SellPageEntryContext)
  if (!context) throw new Error("The Sell page requires SaleWorkspaceProvider")
  return context
}

/**
 * The Sell page's catalog view (section, search, filters, sort), kept in the
 * page's address. The page hands it to the provider, which passes it on to
 * the sale drawn in its body.
 */
export type SellCatalogControl = {
  view: SellCatalogView
  /**
   * Changes only the keys given. A whole view built from a copy one render
   * old would undo a key typed a moment before (a Min, then a Max at once).
   */
  change: (patch: Partial<SellCatalogView>) => void
}

export const SellCatalogContext = createContext<SellCatalogControl | null>(null)

/** The page's catalog view, or one kept in memory when no page shares one. */
export function useSellCatalogView(): SellCatalogControl {
  const shared = useContext(SellCatalogContext)
  const [view, setView] = useState<SellCatalogView>({})
  const change = useCallback(
    (patch: Partial<SellCatalogView>) =>
      setView((current) => ({ ...current, ...patch })),
    []
  )
  return shared ?? { view, change }
}
