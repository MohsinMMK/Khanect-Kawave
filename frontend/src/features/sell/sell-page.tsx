import { useEffect, useMemo, useRef } from "react"

import type { SellCatalogView } from "./sell-catalog"
import { useSellPageEntry } from "./sell-page-slot"

/**
 * The Sell page in Home (owner decision, 3 Dec 2026): a real page beside the
 * sidebar, not a sheet over another page. The sale itself lives in
 * `SaleWorkspaceProvider`, so its cart is kept while staff visit other pages;
 * this page only gives it a place to draw and says who arrived.
 *
 * `replacementFor` and `customer` come from a link (a document's replacement
 * sale, a customer's Sell to), and `order` and `table` from Tables. They are used once: `onArrived` takes them out
 * of the address, so Back or a section change never applies them again.
 */
export function SellPage({
  replacementFor,
  customer,
  exchange,
  order,
  table,
  onArrived,
  view,
  onViewChange,
}: {
  replacementFor?: string
  customer?: string
  /** The return an exchange has just saved. */
  exchange?: string
  /** An open order to bring up, or a table to start one at, from Tables. */
  order?: string
  table?: string
  onArrived?: () => void
  /** The catalog section, search, filters and sort from the address. */
  view?: SellCatalogView
  onViewChange?: (patch: Partial<SellCatalogView>) => void
}) {
  const { setSlot, enterSale, setCatalog } = useSellPageEntry()
  const viewChange = useRef(onViewChange)
  useEffect(() => {
    viewChange.current = onViewChange
  })
  const catalog = useMemo(
    () =>
      view
        ? {
            view,
            change: (patch: Partial<SellCatalogView>) =>
              viewChange.current?.(patch),
          }
        : null,
    [view]
  )
  useEffect(() => {
    setCatalog(catalog)
    return () => setCatalog(null)
  }, [setCatalog, catalog])
  // Only a new link request starts anything; the route's callback is new on
  // each render.
  const arrived = useRef(onArrived)
  useEffect(() => {
    arrived.current = onArrived
  })
  useEffect(() => {
    enterSale(
      replacementFor,
      customer,
      order ? { order } : table ? { table } : undefined,
      exchange
    )
    if (replacementFor || customer || order || table) arrived.current?.()
  }, [enterSale, replacementFor, customer, order, table, exchange])
  // Fills the page frame's height (see index.css), so the sale lays out its
  // own scrolling panes under a title band that stays put.
  return <div ref={setSlot} className="flex min-h-0 min-w-0 flex-1 flex-col" />
}
