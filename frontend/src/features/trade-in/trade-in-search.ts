import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"
import type { RegisterRecordStatus } from "@/lib/api-registers"

/**
 * `/trade-ins` search params. The register shows with its view, search,
 * filters and sort; `new` opens the add form in the trade-in sheet and
 * `trade` a saved trade-in. `create` (sidebar, command palette) becomes
 * `new`. Defaults stay out of the URL.
 */

export type TradeInView = "list" | "cancelled"

export type TradeInsSearch = {
  create?: boolean
  new?: boolean
  /** `cancelled`; the List view stays out of the URL. */
  view?: Exclude<TradeInView, "list">
  q?: string
  status?: RegisterRecordStatus
  /** Inclusive Qatar business dates, `YYYY-MM-DD`. */
  from?: string
  to?: string
  /** `<key>_<asc|desc>`. */
  sort?: string
  /** Opens that trade-in's sheet. */
  trade?: string
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

function optionalDate(value: unknown): string | undefined {
  return typeof value === "string" && DATE_ONLY.test(value) ? value : undefined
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
    from: optionalDate(search.from),
    to: optionalDate(search.to),
    sort: optionalSearchText(search.sort),
    trade: optionalSearchText(search.trade),
  }
}
