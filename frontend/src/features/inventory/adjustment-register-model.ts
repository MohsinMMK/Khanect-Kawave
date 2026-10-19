import {
  DashboardSquare01Icon,
  PackageAddIcon,
  PackageRemoveIcon,
} from "@hugeicons/core-free-icons"

import type {
  RegisterColumnOption,
  RegisterSortOption,
} from "@/components/register-display-menu"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import type { AdjustmentSummary } from "@/lib/types"
import type { RegisterSort } from "@/lib/register-state"

/** The Stock corrections register's views, sort, search params and column ids. */

export type AdjustmentView = "all" | "removed" | "added"
export const ADJUSTMENT_VIEWS: readonly RegisterViewDefinition<AdjustmentView>[] =
  [
    {
      value: "all",
      label: "All corrections",
      description: "Every saved stock correction, latest first.",
      icon: DashboardSquare01Icon,
    },
    {
      value: "removed",
      label: "Stock removed",
      description: "Corrections that lowered the stock value.",
      icon: PackageRemoveIcon,
    },
    {
      value: "added",
      label: "Stock added",
      description: "Corrections that raised the stock value.",
      icon: PackageAddIcon,
    },
  ]
export const DEFAULT_ADJUSTMENT_TABS: readonly AdjustmentView[] = [
  "all",
  "removed",
  "added",
]
export const ADJUSTMENT_TABS_STORAGE_KEY = "kawave.adjustments.tabs"

/** True when the saved correction belongs in the view. */
export function inAdjustmentView(view: AdjustmentView, row: AdjustmentSummary) {
  if (view === "removed") return Number(row.value_total) < 0
  if (view === "added") return Number(row.value_total) > 0
  return true
}

export type AdjustmentSortKey = "saved" | "reason" | "lines" | "value"
export const ADJUSTMENT_SORT_KEYS: readonly AdjustmentSortKey[] = [
  "saved",
  "reason",
  "lines",
  "value",
]
export const DEFAULT_ADJUSTMENT_SORT: RegisterSort<AdjustmentSortKey> =
  "saved_desc"
export const ADJUSTMENT_SORT_OPTIONS: readonly RegisterSortOption<AdjustmentSortKey>[] =
  [
    {
      key: "saved",
      label: "Saved",
      directions: ["Oldest first", "Newest first"],
      initial: "desc",
    },
    {
      key: "reason",
      label: "Reason",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
    {
      key: "lines",
      label: "Lines",
      directions: ["Fewest first", "Most first"],
      initial: "desc",
    },
    {
      key: "value",
      label: "Value",
      directions: ["Lowest first", "Highest first"],
      initial: "desc",
    },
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

export type AdjustmentColumn =
  | "reason"
  | "location"
  | "lines"
  | "value"
  | "note"
  | "document"
export type OptionalAdjustmentColumn = Exclude<AdjustmentColumn, "reason">
export const ADJUSTMENT_COLUMN_IDS: readonly AdjustmentColumn[] = [
  "reason",
  "location",
  "lines",
  "value",
  "note",
  "document",
]
export const OPTIONAL_ADJUSTMENT_COLUMNS: readonly RegisterColumnOption<OptionalAdjustmentColumn>[] =
  [
    { id: "location", label: "Location" },
    { id: "lines", label: "Lines" },
    { id: "value", label: "Value" },
    { id: "note", label: "Note" },
    { id: "document", label: "Document" },
  ]
