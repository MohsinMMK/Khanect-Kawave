import {
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  LeftToRightListBulletIcon,
  PackageReceiveIcon,
  PencilEdit02Icon,
} from "@hugeicons/core-free-icons"

import type { StatusTone } from "@/components/register-cells"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"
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

export const ORDER_VIEWS: readonly RegisterViewDefinition<OrderRegisterView>[] =
  [
    {
      value: "all",
      label: "All orders",
      description: "Every purchase order",
      icon: LeftToRightListBulletIcon,
    },
    {
      value: "draft",
      label: "Drafts",
      description: "Orders still being prepared",
      icon: PencilEdit02Icon,
    },
    {
      value: "confirmed",
      label: "Confirmed",
      description: "Confirmed with the supplier, received or not",
      icon: Clock01Icon,
    },
    {
      value: "partial",
      label: "Partly received",
      description: "Some of the stock has arrived",
      icon: PackageReceiveIcon,
    },
    {
      value: "received",
      label: "Received",
      description: "All of the stock has arrived",
      icon: CheckmarkCircle02Icon,
    },
    {
      value: "cancelled",
      label: "Cancelled",
      description: "Orders that will not be received",
      icon: CancelCircleIcon,
    },
  ]

export const DEFAULT_ORDER_TABS: readonly OrderRegisterView[] = [
  "all",
  "draft",
  "confirmed",
  "received",
]

export const ORDER_TABS_STORAGE_KEY = "kawave.purchase-orders.view-tabs"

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
    order: optionalSearchText(search.order),
  }
}

export function tableSort(sort: OrderSort) {
  const [key, direction] = sort.split("_") as [OrderSortKey, "asc" | "desc"]
  return { key, direction }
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

export function orderStatusTone(
  status: PurchaseOrderSummary["status"]
): StatusTone {
  return status === "draft"
    ? "muted"
    : status === "confirmed"
      ? "primary"
      : "destructive"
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

export function receivingTone(
  status: PurchaseOrderSummary["receipt_status"]
): StatusTone {
  return status === "not_received"
    ? "muted"
    : status === "partially_received"
      ? "warning"
      : "success"
}
