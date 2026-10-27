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
export type OrderStatusFilter = (typeof ORDER_STATUS_FILTERS)[number]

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
 * `/purchase-orders` search params. Defaults (every status and supplier,
 * last changed first, no open sheet) stay out of the URL; `status` is the
 * open view, `order` opens that order's sheet and `create` opens a new order.
 */
export type PurchaseOrdersSearch = {
  create?: boolean
  q?: string
  status?: OrderStatusFilter
  /** Only this supplier's orders. */
  supplier?: string
  sort?: OrderSort
  /** The page from 2; page 1 stays out of the URL. */
  page?: number
  /** Shows this purchase order in the record sheet. */
  order?: string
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
