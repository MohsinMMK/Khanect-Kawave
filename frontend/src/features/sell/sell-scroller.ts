import { createContext, useContext } from "react"

export const SellScrollerContext = createContext<HTMLElement | null>(null)

/**
 * The element the Sell items scroll in. The page itself never scrolls, so
 * the card grid windows its rows against this pane; null before it mounts.
 */
export function useSellScroller() {
  return useContext(SellScrollerContext)
}
