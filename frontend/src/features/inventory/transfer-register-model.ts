import {
  CheckmarkCircle02Icon,
  DashboardSquare01Icon,
  DeliveryTruck01Icon,
} from "@hugeicons/core-free-icons"

import type {
  RegisterColumnOption,
  RegisterSortOption,
} from "@/components/register-display-menu"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import type { TransferSummary } from "@/lib/types"
import type { RegisterSort } from "@/lib/register-state"

/** The Transfers register's statuses, views, sort and column ids. */

const TRANSFER_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  dispatched: "On its way",
  partially_received: "Partly received",
  received: "Received",
  closed: "Closed",
  cancelled: "Discarded",
}

export function transferStatusLabel(status: string) {
  return TRANSFER_STATUS_LABELS[status] ?? "Unknown status"
}

const DONE_STATUSES = new Set(["received", "closed", "cancelled"])

export type TransferView = "all" | "open" | "done"
export const TRANSFER_VIEWS: readonly RegisterViewDefinition<TransferView>[] = [
  {
    value: "all",
    label: "All transfers",
    description: "Every transfer, newest first.",
    icon: DashboardSquare01Icon,
  },
  {
    value: "open",
    label: "Open",
    description: "Drafts and transfers still on their way.",
    icon: DeliveryTruck01Icon,
  },
  {
    value: "done",
    label: "Done",
    description: "Received, closed and discarded transfers.",
    icon: CheckmarkCircle02Icon,
  },
]
export const TRANSFER_VIEW_VALUES: readonly TransferView[] = [
  "all",
  "open",
  "done",
]
export const DEFAULT_TRANSFER_TABS: readonly TransferView[] = [
  "all",
  "open",
  "done",
]
export const TRANSFER_TABS_STORAGE_KEY = "kawave.transfers.tabs"

/** True when the transfer belongs in the view. */
export function inTransferView(view: TransferView, status: string) {
  if (view === "open") return !DONE_STATUSES.has(status)
  if (view === "done") return DONE_STATUSES.has(status)
  return true
}

export type TransferSortKey = "created" | "sent" | "route"
export const TRANSFER_SORT_KEYS: readonly TransferSortKey[] = [
  "created",
  "sent",
  "route",
]
export const DEFAULT_TRANSFER_SORT: RegisterSort<TransferSortKey> =
  "created_desc"
export const TRANSFER_SORT_OPTIONS: readonly RegisterSortOption<TransferSortKey>[] =
  [
    {
      key: "created",
      label: "Created",
      directions: ["Oldest first", "Newest first"],
      initial: "desc",
    },
    {
      key: "sent",
      label: "Sent",
      directions: ["Oldest first", "Newest first"],
      initial: "desc",
    },
    {
      key: "route",
      label: "From",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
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

export type TransferColumn = "route" | "status" | "note" | "created" | "sent"
export type OptionalTransferColumn = Exclude<TransferColumn, "route">
export const TRANSFER_COLUMN_IDS: readonly TransferColumn[] = [
  "route",
  "status",
  "note",
  "created",
  "sent",
]
export const OPTIONAL_TRANSFER_COLUMNS: readonly RegisterColumnOption<OptionalTransferColumn>[] =
  [
    { id: "status", label: "Status" },
    { id: "note", label: "Note" },
    { id: "created", label: "Created" },
    { id: "sent", label: "Sent" },
  ]

/** "Main shop → Branch". */
export function transferRoute(
  row: Pick<TransferSummary, "source_location_id" | "dest_location_id">,
  locationName: (id: string) => string
) {
  return `${locationName(row.source_location_id)} → ${locationName(row.dest_location_id)}`
}
