import { createContext, useContext } from "react"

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

/** What the Sell page tells the provider: where to draw, and who arrived. */
export const SellPageEntryContext = createContext<{
  /** The page's body element, or null when the page leaves. */
  setSlot: (slot: HTMLElement | null) => void
  /**
   * Makes sure a draft is ready for this visit: a fresh one after a completed
   * sale, the replacement sale or customer a link asked for, otherwise the
   * kept cart.
   */
  enterSale: (replacementFor?: string, customerId?: string) => void
} | null>(null)

export function useSellPageEntry() {
  const context = useContext(SellPageEntryContext)
  if (!context) throw new Error("The Sell page requires SaleWorkspaceProvider")
  return context
}
