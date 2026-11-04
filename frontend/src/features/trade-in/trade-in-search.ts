import {
  optionalSearchChoice,
  optionalSearchDate,
  optionalSearchPage,
  optionalSearchText,
} from "@/lib/route-search"
import type { RegisterRecordStatus } from "@/lib/api-registers"

/**
 * `/trade-ins` search params. The register shows with its view, search,
 * filters and sort; `new` opens the add form in the trade-in sheet and
 * `trade` a saved trade-in. `create` (sidebar, command palette) becomes
 * `new`. Defaults stay out of the URL.
 */

export type TradeInView = "table" | "list" | "cancelled"

export type TradeInsSearch = {
  create?: boolean
  new?: boolean
  /** `list` or `cancelled`; the Table view stays out of the URL. */
  view?: Exclude<TradeInView, "table">
  q?: string
  status?: RegisterRecordStatus
  /** Inclusive Qatar business dates, `YYYY-MM-DD`. */
  from?: string
  to?: string
  /** `<key>_<asc|desc>`. */
  sort?: string
  /** The register page from 2; page 1 stays out of the URL. */
  page?: number
  /** Opens that trade-in's sheet. */
  trade?: string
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
    view: optionalSearchChoice(search.view, ["cancelled"]),
    q: optionalSearchText(search.q),
    status: optionalSearchChoice(search.status, ["posted", "cancelled"]),
    from: optionalSearchDate(search.from),
    to: optionalSearchDate(search.to),
    sort: optionalSearchText(search.sort),
    page: optionalSearchPage(search.page),
    trade: optionalSearchText(search.trade),
  }
}
