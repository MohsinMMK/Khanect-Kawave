import {
  Archive02Icon,
  KanbanIcon,
  LeftToRightListBulletIcon,
} from "@hugeicons/core-free-icons"

import type {
  RegisterColumnOption,
  RegisterSortOption,
} from "@/components/register-display-menu"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import type {
  CustomerBalance,
  CustomerSortKey,
  PartyEntityType,
} from "@/lib/types"
import {
  initialCustomerDirection,
  type CustomerView,
} from "./customer-register-search"

/** Every Customers register view, in picker order. */
export const CUSTOMER_VIEWS: readonly RegisterViewDefinition<CustomerView>[] = [
  {
    value: "list",
    label: "List",
    description: "Every active customer in a table",
    icon: LeftToRightListBulletIcon,
  },
  {
    value: "board",
    label: "Board",
    description: "Columns for overdue, owes and settled",
    icon: KanbanIcon,
  },
  {
    value: "archived",
    label: "Archived",
    description: "Customers taken off the lists",
    icon: Archive02Icon,
  },
]

export const DEFAULT_CUSTOMER_TABS: readonly CustomerView[] = [
  "list",
  "board",
  "archived",
]

export const CUSTOMER_TABS_STORAGE_KEY = "kawave.customers.tabs"
export const CUSTOMER_COLUMNS_STORAGE_KEY = "kawave.customers.hidden-columns"

const SORT_LABELS: Record<CustomerSortKey, string> = {
  name: "Name",
  owed: "Still owed",
  activity: "Last activity",
  added: "Added",
}

const DIRECTION_LABELS: Record<CustomerSortKey, readonly [string, string]> = {
  name: ["A to Z", "Z to A"],
  owed: ["Smallest first", "Largest first"],
  activity: ["Oldest first", "Newest first"],
  added: ["Oldest first", "Newest first"],
}

/** The server sort keys as the Display menu offers them. */
export const CUSTOMER_SORT_OPTIONS: readonly RegisterSortOption<CustomerSortKey>[] =
  (["name", "owed", "activity", "added"] as const).map((key) => ({
    key,
    label: SORT_LABELS[key],
    directions: DIRECTION_LABELS[key],
    initial: initialCustomerDirection(key),
  }))

export type OptionalCustomerColumn =
  | "phone"
  | "email"
  | "group"
  | "activity"
  | "added"

/** List columns the viewer may hide in the Display menu. */
export const OPTIONAL_CUSTOMER_COLUMNS: readonly RegisterColumnOption<OptionalCustomerColumn>[] =
  [
    { id: "phone", label: "Phone" },
    { id: "email", label: "Email" },
    { id: "group", label: "Group" },
    { id: "activity", label: "Last activity" },
    { id: "added", label: "Added" },
  ]

export const OPTIONAL_CUSTOMER_COLUMN_IDS = OPTIONAL_CUSTOMER_COLUMNS.map(
  (column) => column.id
)

export function customerBalanceLabel(state: CustomerBalance): string {
  if (state === "overdue") return "Overdue"
  if (state === "owing") return "Owes"
  return "Settled"
}

export function customerTypeLabel(type: PartyEntityType): string {
  if (type === "company") return "Company"
  if (type === "person") return "Person"
  return "Not set"
}

/** Up to two letters for the identity tile: first letters of the first two words. */
export function customerInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
    .toLocaleUpperCase()
}
