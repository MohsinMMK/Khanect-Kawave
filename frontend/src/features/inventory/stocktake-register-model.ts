import {
  CheckmarkCircle02Icon,
  DashboardSquare01Icon,
  TaskEdit01Icon,
} from "@hugeicons/core-free-icons"

import type {
  RegisterColumnOption,
  RegisterSortOption,
} from "@/components/register-display-menu"
import type { StatusTone } from "@/components/register-cells"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import type { StocktakeSession, StocktakeSummary } from "@/lib/types"
import type { RegisterSort } from "@/lib/register-state"
import { isStocktakeApproved } from "./stocktake-state"

/** The Stock counts register's states, views, sort and column ids. */

type StocktakeState = { label: string; tone: StatusTone }

/** Applied, Out of date or Draft, in that order of weight. */
export function stocktakeState(
  session: StocktakeSummary | StocktakeSession
): StocktakeState {
  if (isStocktakeApproved(session)) return { label: "Applied", tone: "success" }
  if (session.stale) return { label: "Out of date", tone: "destructive" }
  return session.status === "draft"
    ? { label: "Draft", tone: "muted" }
    : { label: session.status, tone: "muted" }
}

/** The count's name: its note, or "Stock count" when it has none. */
export function stocktakeName(session: { note: string }) {
  return session.note.trim() || "Stock count"
}

export type StocktakeView = "all" | "open" | "applied"
export const STOCKTAKE_VIEWS: readonly RegisterViewDefinition<StocktakeView>[] =
  [
    {
      value: "all",
      label: "All counts",
      description: "Every stock count, latest first.",
      icon: DashboardSquare01Icon,
    },
    {
      value: "open",
      label: "Open",
      description: "Drafts still being counted.",
      icon: TaskEdit01Icon,
    },
    {
      value: "applied",
      label: "Applied",
      description: "Counts the owner has applied to stock.",
      icon: CheckmarkCircle02Icon,
    },
  ]
export const STOCKTAKE_VIEW_VALUES: readonly StocktakeView[] = [
  "all",
  "open",
  "applied",
]
export const DEFAULT_STOCKTAKE_TABS: readonly StocktakeView[] = [
  "all",
  "open",
  "applied",
]
export const STOCKTAKE_TABS_STORAGE_KEY = "kawave.stocktakes.tabs"

/** True when the count belongs in the view. */
export function inStocktakeView(view: StocktakeView, row: StocktakeSummary) {
  if (view === "open") return !isStocktakeApproved(row)
  if (view === "applied") return isStocktakeApproved(row)
  return true
}

export type StocktakeSortKey = "updated" | "started" | "name"
export const STOCKTAKE_SORT_KEYS: readonly StocktakeSortKey[] = [
  "updated",
  "started",
  "name",
]
export const DEFAULT_STOCKTAKE_SORT: RegisterSort<StocktakeSortKey> =
  "updated_desc"
export const STOCKTAKE_SORT_OPTIONS: readonly RegisterSortOption<StocktakeSortKey>[] =
  [
    {
      key: "updated",
      label: "Updated",
      directions: ["Oldest first", "Newest first"],
      initial: "desc",
    },
    {
      key: "started",
      label: "Count started",
      directions: ["Oldest first", "Newest first"],
      initial: "desc",
    },
    {
      key: "name",
      label: "Name",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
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

export type StocktakeColumn =
  | "name"
  | "location"
  | "status"
  | "counted"
  | "started"
  | "updated"
export type OptionalStocktakeColumn = Exclude<StocktakeColumn, "name">
export const STOCKTAKE_COLUMN_IDS: readonly StocktakeColumn[] = [
  "name",
  "location",
  "status",
  "counted",
  "started",
  "updated",
]
export const OPTIONAL_STOCKTAKE_COLUMNS: readonly RegisterColumnOption<OptionalStocktakeColumn>[] =
  [
    { id: "location", label: "Location" },
    { id: "status", label: "Status" },
    { id: "counted", label: "Counted" },
    { id: "started", label: "Count started" },
    { id: "updated", label: "Updated" },
  ]
