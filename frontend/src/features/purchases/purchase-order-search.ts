import {
  optionalSearchChoice,
  optionalSearchPage,
  optionalSearchText,
} from "@/lib/route-search"
import type { PurchaseOrderSummary } from "@/lib/types"

/* ------------------------------------------------------------------------ */
/* URL search contract                                                       */
/* ------------------------------------------------------------------------ */

const ORDER_STATUS_FILTERS = [
  "draft",
  "confirmed",
  "partial",
  "received",
  "cancelled",
] as const
type OrderStatusFilter = (typeof ORDER_STATUS_FILTERS)[number]

/** The register's views: every order, then one per natural status. */
export type OrderRegisterView = "all" | OrderStatusFilter

export type OrderSortKey = "updated" | "number" | "supplier" | "total"
const ORDER_SORTS = [
  "updated_asc",
  "updated_desc",
  "number_asc",
  "number_desc",
  "supplier_asc",
  "supplier_desc",
  "total_asc",
  "total_desc",
] as const
export type OrderSort = (typeof ORDER_SORTS)[number]
/** Last changed first, kept out of the URL. */
export const DEFAULT_ORDER_SORT: OrderSort = "updated_desc"

/**
 * `/purchase-orders` search params. `order` opens that order's page,
 * `create` opens a new order, `planning` shows Reorder planning and `rule`
 * opens one reorder rule there. With `create`, `supplier` starts the new
 * order from that supplier (a supplier's New purchase order) and the page
 * drops both once the sheet opens. Without `create`, `status`, `supplier`,
 * `sort` and `page` are older links' register state: the page opens the
 * matching view once and drops them (views are kept in this browser now).
 */
export type PurchaseOrdersSearch = {
  create?: boolean
  q?: string
  status?: OrderStatusFilter
  /**
   * With `create`: the supplier the new order starts with. Otherwise an
   * older link's "only this supplier's orders".
   */
  supplier?: string
  sort?: OrderSort
  /** The page from 2; page 1 stays out of the URL. */
  page?: number
  /** Shows this purchase order's page. */
  order?: string
  /** Shows Reorder planning instead of the orders. */
  planning?: boolean
  /** On Reorder planning, the item whose rule is open. */
  rule?: string
}

export function validatePurchaseOrdersSearch(
  search: Record<string, unknown>
): PurchaseOrdersSearch {
  const sort = optionalSearchChoice(search.sort, ORDER_SORTS)
  return {
    create:
      search.create === true || search.create === "true" ? true : undefined,
    q: optionalSearchText(search.q),
    status: optionalSearchChoice(search.status, ORDER_STATUS_FILTERS),
    supplier: optionalSearchText(search.supplier),
    sort: sort === DEFAULT_ORDER_SORT ? undefined : sort,
    page: optionalSearchPage(search.page),
    order: optionalSearchText(search.order),
    planning:
      search.planning === true || search.planning === "true" ? true : undefined,
    rule: optionalSearchText(search.rule),
  }
}

/* ------------------------------------------------------------------------ */
/* Statuses                                                                  */
/* ------------------------------------------------------------------------ */

export function orderStatusLabel(
  status: PurchaseOrderSummary["status"]
): string {
  return status === "draft"
    ? "Draft"
    : status === "confirmed"
      ? "Confirmed"
      : "Cancelled"
}

export function receivingLabel(
  status: PurchaseOrderSummary["receipt_status"]
): string {
  return status === "not_received"
    ? "Not received"
    : status === "partially_received"
      ? "Partially received"
      : "Fully received"
}
