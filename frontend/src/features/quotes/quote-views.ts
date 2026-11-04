import {
  GridViewIcon,
  KanbanIcon,
  LayoutTable01Icon,
  LeftToRightListBulletIcon,
  PieChart01Icon,
} from "@hugeicons/core-free-icons"

import type {
  RegisterColumnOption,
  RegisterSortOption,
} from "@/components/register-display-menu"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import type { SalesWorkSortKey } from "@/lib/types"
import type { QuoteView } from "./quote-search"

/** Every register view, in picker order. */
export const QUOTE_VIEWS: readonly RegisterViewDefinition<QuoteView>[] = [
  {
    value: "table",
    label: "Table",
    description: "Every quote in a table",
    icon: LayoutTable01Icon,
  },
  {
    value: "list",
    label: "List",
    description: "Every quote in short rows",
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

/** Cards and Overview stay a + View away. */
export const DEFAULT_QUOTE_TABS: readonly QuoteView[] = [
  "table",
  "list",
  "board",
]

export const QUOTE_TABS_STORAGE_KEY = "kawave.quotes.tabs.v2"
export const QUOTE_COLUMNS_STORAGE_KEY = "kawave.quotes.hidden-columns"

export const QUOTE_COLUMN_ORDER_STORAGE_KEY = "kawave.quotes.column-order"
export const QUOTE_PAGE_SIZE_STORAGE_KEY = "kawave.quotes.page-size"
/** Where this browser keeps the quote record's Drawer or Full page choice. */
export const QUOTE_LAYOUT_STORAGE_KEY = "kawave.quotes.sheet-layout"

/** Display menu sort choices; Last change starts newest first. */
export const QUOTE_SORT_OPTIONS: readonly RegisterSortOption<SalesWorkSortKey>[] =
  [
    {
      key: "date",
      label: "Last change",
      directions: ["Oldest first", "Newest first"],
      initial: "desc",
    },
    {
      key: "expires",
      label: "Valid until",
      directions: ["Soonest first", "Latest first"],
      initial: "asc",
    },
    {
      key: "total",
      label: "Amount",
      directions: ["Smallest first", "Largest first"],
      initial: "asc",
    },
    {
      key: "customer",
      label: "Customer",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
    {
      key: "number",
      label: "Number",
      directions: ["Lowest first", "Highest first"],
      initial: "asc",
    },
  ]

/** Every List column, in default order. */
export const QUOTE_COLUMN_IDS = [
  "number",
  "customer",
  "type",
  "status",
  "created",
  "expires",
  "updated",
  "total",
] as const
export type QuoteColumn = (typeof QUOTE_COLUMN_IDS)[number]

/** Table columns a person may hide; number and total always show. */
export const OPTIONAL_QUOTE_COLUMNS = [
  { id: "customer", label: "Customer" },
  { id: "type", label: "Type" },
  { id: "status", label: "Status" },
  { id: "created", label: "Created" },
  { id: "expires", label: "Valid until" },
  { id: "updated", label: "Last change" },
] as const satisfies readonly RegisterColumnOption<QuoteColumn>[]
export type OptionalQuoteColumn = (typeof OPTIONAL_QUOTE_COLUMNS)[number]["id"]
export const OPTIONAL_QUOTE_COLUMN_IDS: readonly OptionalQuoteColumn[] =
  OPTIONAL_QUOTE_COLUMNS.map((column) => column.id)
