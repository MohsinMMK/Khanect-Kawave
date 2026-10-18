import {
  GridViewIcon,
  KanbanIcon,
  LeftToRightListBulletIcon,
  PieChart01Icon,
} from "@hugeicons/core-free-icons"

import type {
  RegisterSortOptions,
  RegisterViewDefinition,
} from "@/components/register-view-state"
import type { SalesWorkSortKey } from "@/lib/types"
import { QUOTE_SORT_KEYS, type QuoteView } from "./quote-search"

/** Every register view, in picker order. */
export const QUOTE_VIEWS: readonly RegisterViewDefinition<QuoteView>[] = [
  {
    value: "list",
    label: "List",
    description: "Every quote in a table",
    icon: LeftToRightListBulletIcon,
  },
  {
    value: "board",
    label: "Board",
    description: "Columns from draft to invoiced",
    icon: KanbanIcon,
  },
  {
    value: "cards",
    label: "Cards",
    description: "One card per quote",
    icon: GridViewIcon,
  },
  {
    value: "overview",
    label: "Overview",
    description: "Totals and what needs a follow-up",
    icon: PieChart01Icon,
  },
]

export const DEFAULT_QUOTE_TABS: readonly QuoteView[] = [
  "list",
  "board",
  "cards",
  "overview",
]

export const QUOTE_TABS_STORAGE_KEY = "kawave.quotes.tabs"
export const QUOTE_COLUMNS_STORAGE_KEY = "kawave.quotes.hidden-columns"

export const QUOTE_SORT_OPTIONS: RegisterSortOptions<SalesWorkSortKey> = {
  keys: QUOTE_SORT_KEYS,
  labels: {
    date: "Last change",
    expires: "Valid until",
    total: "Amount",
    customer: "Customer",
    number: "Number",
  },
  directions: {
    date: ["Oldest first", "Newest first"],
    expires: ["Soonest first", "Latest first"],
    total: ["Smallest first", "Largest first"],
    customer: ["A to Z", "Z to A"],
    number: ["Lowest first", "Highest first"],
  },
  descendingFirst: ["date"],
}

/** Table columns a person may hide; number, total and actions always show. */
export const OPTIONAL_QUOTE_COLUMNS = [
  { id: "customer", label: "Customer" },
  { id: "type", label: "Type" },
  { id: "status", label: "Status" },
  { id: "created", label: "Created" },
  { id: "expires", label: "Valid until" },
  { id: "updated", label: "Last change" },
] as const
export type OptionalQuoteColumn = (typeof OPTIONAL_QUOTE_COLUMNS)[number]["id"]
