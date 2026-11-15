import { useState } from "react"

import type { LotRegisterSortKey, LotRegisterStatus } from "@/lib/types"
import type { SortDirection } from "@/components/database/database-model"

/** A legacy URL sort value: `created_desc`. */
type RegisterSort<K extends string> = `${K}_${SortDirection}`

/** Every `key_asc` / `key_desc` pair, for a route's `validateSearch`. */
export function sortValues<K extends string>(
  keys: readonly K[]
): RegisterSort<K>[] {
  return keys.flatMap((key) => [
    `${key}_asc` as RegisterSort<K>,
    `${key}_desc` as RegisterSort<K>,
  ])
}

/**
 * The Inventory registers' URL search params and the values their routes
 * accept. Kept apart from the register databases, whose columns carry
 * icons, so route parsing loads with the first page without them.
 */

/**
 * Register state for the Inventory pages: the route's search params when
 * the page is routed, local state otherwise (tests and embeds).
 */
export function useInventorySearch<S extends object>(
  search: S | undefined,
  onSearchChange: ((patch: Partial<S>) => void) | undefined
): [S, (patch: Partial<S>) => void] {
  const [local, setLocal] = useState<S>(() => ({}) as S)
  if (search && onSearchChange) return [search, onSearchChange]
  return [local, (patch) => setLocal((current) => ({ ...current, ...patch }))]
}

export type LotView = "all" | "expiring" | "expired"
/** Every view, in order; also the tabs shown by default. */
export const LOT_VIEW_VALUES: readonly LotView[] = [
  "all",
  "expiring",
  "expired",
]
export const LOT_SORT_KEYS: readonly LotRegisterSortKey[] = [
  "expiry",
  "item",
  "batch",
  "quantity",
  "created",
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
  sort?: RegisterSort<LotRegisterSortKey>
  /** The page from 2; page 1 stays out of the URL. */
  page?: number
  /** Opens that batch's sheet. */
  batch?: string
}

export type TransferView = "all" | "open" | "done"
export const TRANSFER_VIEW_VALUES: readonly TransferView[] = [
  "all",
  "open",
  "done",
]
export type TransferSortKey = "created" | "sent" | "route"
export const TRANSFER_SORT_KEYS: readonly TransferSortKey[] = [
  "created",
  "sent",
  "route",
]
export type TransferSearch = {
  create?: boolean
  view?: TransferView
  q?: string
  location?: string
  sort?: RegisterSort<TransferSortKey>
  /** Opens that transfer's sheet. */
  transfer?: string
}

export type StocktakeView = "all" | "open" | "applied"
export const STOCKTAKE_VIEW_VALUES: readonly StocktakeView[] = [
  "all",
  "open",
  "applied",
]
export type StocktakeSortKey = "updated" | "started" | "name"
export const STOCKTAKE_SORT_KEYS: readonly StocktakeSortKey[] = [
  "updated",
  "started",
  "name",
]
export type StocktakeSearch = {
  create?: boolean
  view?: StocktakeView
  q?: string
  location?: string
  status?: string
  sort?: RegisterSort<StocktakeSortKey>
  /** The open count's sheet. */
  stocktake?: string
}

export type AdjustmentView = "all" | "removed" | "added"
type AdjustmentSortKey = "saved" | "reason" | "lines" | "value"
export const ADJUSTMENT_SORT_KEYS: readonly AdjustmentSortKey[] = [
  "saved",
  "reason",
  "lines",
  "value",
]
export type AdjustmentSearch = {
  create?: boolean
  view?: AdjustmentView
  q?: string
  reason?: string
  location?: string
  sort?: RegisterSort<AdjustmentSortKey>
  /** Opens that stock correction's sheet. */
  adjustment?: string
}

/**
 * Stock history's views: every entry, or one kind of entry (the API's
 * `event_kind`). Transfer legs are stored as stock corrections, so they show
 * under Corrections.
 */
export type MovementView =
  | "all"
  | "sale"
  | "receipt"
  | "adjustment"
  | "return_in"
  | "return_out"
  | "opening"
export const MOVEMENT_VIEW_VALUES = [
  "sale",
  "receipt",
  "adjustment",
  "return_in",
  "return_out",
  "opening",
] as const satisfies readonly MovementView[]
/**
 * Stock history's URL search params: the open view and the search text
 * (`q`, matched by the API). Defaults stay out of the URL.
 */
export type StockMovementsSearch = {
  view?: Exclude<MovementView, "all">
  q?: string
}
