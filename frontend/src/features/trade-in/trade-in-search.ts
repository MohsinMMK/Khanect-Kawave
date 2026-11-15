import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

/**
 * `/trade-ins` search params. The register's views, filters and sort live
 * in its saved views (this browser), so the URL keeps only the search,
 * the open trade-in (`trade`) and the add form (`new`); `create` (sidebar,
 * command palette) becomes `new`. Older links that asked for the Cancelled
 * tab (`view=cancelled` or `status=cancelled`) open the Cancelled view
 * once and leave the URL; their other filters, sort and page are dropped.
 */

export type TradeInsSearch = {
  create?: boolean
  new?: boolean
  q?: string
  /** Opens that trade-in's peek, or its full page. */
  trade?: string
  /** Legacy: an older link's Cancelled tab, read once. */
  view?: "cancelled"
  /** Legacy: an older link's Status filter, read once. */
  status?: "posted" | "cancelled"
}

function optionalFlag(value: unknown): true | undefined {
  return value === true || value === "true" ? true : undefined
}

export function validateTradeInsSearch(
  search: Record<string, unknown>
): TradeInsSearch {
  return {
    create: optionalFlag(search.create),
    new: optionalFlag(search.new),
    q: optionalSearchText(search.q),
    trade: optionalSearchText(search.trade),
    view: optionalSearchChoice(search.view, ["cancelled"]),
    status: optionalSearchChoice(search.status, ["posted", "cancelled"]),
  }
}
