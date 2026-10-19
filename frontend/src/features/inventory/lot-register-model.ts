import { useMemo } from "react"
import {
  Alert02Icon,
  Clock01Icon,
  LeftToRightListBulletIcon,
} from "@hugeicons/core-free-icons"
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query"

import type { RegisterSortOption } from "@/components/register-display-menu"
import type { StatusTone } from "@/components/register-cells"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { fetchLotRegister } from "@/lib/api"
import { locationLabel } from "@/lib/location-label"
import { keys } from "@/lib/query-keys"
import type {
  LotRegisterFilters,
  LotRegisterPage,
  LotRegisterPlace,
  LotRegisterRow,
  LotRegisterSortKey,
  LotRegisterStatus,
} from "@/lib/types"
import type { RegisterSort } from "@/lib/register-state"

/**
 * The Batches & expiry register's views, sort, columns, search params and
 * statuses, and its paged query (`GET /api/inventory/lots`).
 */

export type LotView = "all" | "expiring" | "expired"
export const LOT_VIEWS: readonly RegisterViewDefinition<LotView>[] = [
  {
    value: "all",
    label: "All",
    description: "Batches with stock left",
    icon: LeftToRightListBulletIcon,
  },
  {
    value: "expiring",
    label: "Expiring soon",
    description: "Batches close to their expiry date",
    icon: Clock01Icon,
  },
  {
    value: "expired",
    label: "Expired",
    description: "Batches past their expiry date",
    icon: Alert02Icon,
  },
]
/** Every view, in order; also the tabs shown by default. */
export const LOT_VIEW_VALUES: readonly LotView[] = LOT_VIEWS.map(
  (view) => view.value
)
export const LOT_TABS_STORAGE_KEY = "kawave.lots.views"

export type LotSortKey = LotRegisterSortKey
export const LOT_SORT_KEYS: readonly LotSortKey[] = [
  "expiry",
  "item",
  "batch",
  "quantity",
  "created",
]
export const DEFAULT_LOT_SORT: RegisterSort<LotSortKey> = "expiry_asc"
export const LOT_SORT_OPTIONS: readonly RegisterSortOption<LotSortKey>[] = [
  {
    key: "expiry",
    label: "Expiry",
    directions: ["Soonest first", "Latest first"],
    initial: "asc",
  },
  {
    key: "item",
    label: "Item",
    directions: ["A to Z", "Z to A"],
    initial: "asc",
  },
  {
    key: "batch",
    label: "Batch number",
    directions: ["A to Z", "Z to A"],
    initial: "asc",
  },
  {
    key: "quantity",
    label: "Quantity",
    directions: ["Lowest first", "Highest first"],
    initial: "desc",
  },
  {
    key: "created",
    label: "Received",
    directions: ["Oldest first", "Newest first"],
    initial: "desc",
  },
]

export type LotColumn =
  | "batch"
  | "item"
  | "sku"
  | "expiry"
  | "quantity"
  | "status"
  | "location"
  | "supplier"
  | "created"
export type OptionalLotColumn = Exclude<LotColumn, "batch">
export const LOT_COLUMN_IDS: readonly LotColumn[] = [
  "batch",
  "item",
  "sku",
  "expiry",
  "quantity",
  "status",
  "location",
  "supplier",
  "created",
]
export const OPTIONAL_LOT_COLUMNS: readonly {
  id: OptionalLotColumn
  label: string
}[] = [
  { id: "item", label: "Item" },
  { id: "sku", label: "Item code" },
  { id: "expiry", label: "Expiry" },
  { id: "quantity", label: "Quantity" },
  { id: "status", label: "Status" },
  { id: "location", label: "Location" },
  { id: "supplier", label: "Supplier" },
  { id: "created", label: "Received" },
]

export const LOT_STATUSES: readonly LotRegisterStatus[] = [
  "open",
  "expiring",
  "expired",
  "empty",
]

export type LotSearch = {
  view?: LotView
  q?: string
  /** Narrows the All view; the other views fix their own status. */
  status?: LotRegisterStatus
  location?: string
  sort?: RegisterSort<LotSortKey>
  /** Opens that batch's sheet. */
  batch?: string
}

type LotStatus = { tone: StatusTone; label: string }

/** A batch's status in shop words. */
export function lotStatus(status: string): LotStatus {
  switch (status) {
    case "open":
      return { tone: "success", label: "In stock" }
    case "expiring":
      return { tone: "warning", label: "Expiring soon" }
    case "expired":
      return { tone: "destructive", label: "Expired" }
    case "empty":
      return { tone: "muted", label: "None left" }
    default:
      return { tone: "muted", label: status }
  }
}

export const LOT_STATUS_OPTIONS = LOT_STATUSES.map((status) => ({
  value: status,
  label: lotStatus(status).label,
}))

/** The item a batch belongs to: product, then its variant when it differs. */
export function lotItemName(
  row: Pick<LotRegisterRow, "product_name" | "variant_name" | "sku">
): string {
  const product = row.product_name.trim()
  const variant = row.variant_name.trim()
  if (product && variant && variant !== product)
    return `${product} · ${variant}`
  return product || variant || row.sku || "Item"
}

/** Where a batch is held, in shop words. */
export function lotPlaceName(place: LotRegisterPlace): string {
  if (place.in_transit) return "In transit"
  return locationLabel({
    id: place.location_id,
    name: place.location_name,
    code: place.location_code,
  })
}

/** The Location column: the one place, or how many hold the batch. */
export function lotPlacesSummary(places: readonly LotRegisterPlace[]): string {
  if (places.length === 0) return ""
  if (places.length === 1) return lotPlaceName(places[0]!)
  return `${places.length} locations`
}

/**
 * What the server filters on: the view's own status, else the Status
 * filter; All without one leaves out batches with nothing left.
 */
export function lotViewFilter(
  view: LotView,
  status: LotRegisterStatus | undefined
): Pick<LotRegisterFilters, "status" | "in_stock"> {
  if (view === "expiring") return { status: "expiring" }
  if (view === "expired") return { status: "expired" }
  return status ? { status } : { in_stock: true }
}

const LOT_PAGE_SIZE = 50

/** The register's pages; under the `lots` key, so lot changes refresh it. */
export function useLotRegisterPages(
  query: Omit<LotRegisterFilters, "offset" | "limit">,
  enabled: boolean
) {
  const pages = useInfiniteQuery({
    queryKey: keys.lotRegister(JSON.stringify(query)),
    placeholderData: keepPreviousData,
    initialPageParam: 0,
    enabled,
    getNextPageParam: (lastPage: LotRegisterPage, all: LotRegisterPage[]) =>
      lastPage.has_more
        ? all.reduce((count, page) => count + page.rows.length, 0)
        : undefined,
    queryFn: ({ pageParam, signal }) =>
      fetchLotRegister(
        { ...query, offset: pageParam, limit: LOT_PAGE_SIZE },
        signal
      ),
  })
  const rows = useMemo(
    () => pages.data?.pages.flatMap((page) => page.rows) ?? [],
    [pages.data]
  )
  return {
    pages,
    rows,
    total: pages.data?.pages[0]?.total ?? rows.length,
    // Load more belongs to the query on screen, not the one being replaced.
    hasMore: Boolean(pages.hasNextPage) && !pages.isPlaceholderData,
  }
}
