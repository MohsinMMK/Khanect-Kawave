import {
  ArrowTurnBackwardIcon,
  PieChart01Icon,
  GridViewIcon,
  KanbanIcon,
  Layers01Icon,
  LayoutTable01Icon,
  LeftToRightListBulletIcon,
  NoteEditIcon,
} from "@hugeicons/core-free-icons"

import type {
  RegisterColumnOption,
  RegisterSortOption,
} from "@/components/register-display-menu"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import type { RegisterSortKey } from "@/lib/types"
import {
  INVOICE_SORT_KEYS,
  type InvoicePaymentFilter,
  type InvoiceView,
} from "./invoice-search"

/** Every register view, in picker order. */
export const INVOICE_VIEWS: readonly RegisterViewDefinition<InvoiceView>[] = [
  {
    value: "table",
    label: "Table",
    description: "Every invoice in a table",
    icon: LayoutTable01Icon,
  },
  {
    value: "list",
    label: "List",
    description: "Every invoice in short rows",
    icon: LeftToRightListBulletIcon,
  },
  {
    value: "board",
    label: "Board",
    description: "Columns for open, overdue and paid",
    icon: KanbanIcon,
  },
  {
    value: "cards",
    label: "Cards",
    description: "One card per invoice",
    icon: GridViewIcon,
  },
  {
    value: "overview",
    label: "Overview",
    description: "Totals and what is due next",
    icon: PieChart01Icon,
  },
  {
    value: "grouped",
    label: "Grouped",
    description: "The list split by payment status",
    icon: Layers01Icon,
  },
  {
    value: "drafts",
    label: "Drafts",
    description: "Invoices not saved yet",
    icon: NoteEditIcon,
  },
  {
    value: "returns",
    label: "Returns",
    description: "Goods taken back",
    icon: ArrowTurnBackwardIcon,
  },
]

/** Cards, Overview and Grouped stay a + View away. */
export const DEFAULT_INVOICE_TABS: readonly InvoiceView[] = [
  "table",
  "list",
  "board",
  "drafts",
  "returns",
]

export const INVOICE_TABS_STORAGE_KEY = "kawave.invoices.tabs.v2"
export const INVOICE_COLUMNS_STORAGE_KEY = "kawave.invoices.hidden-columns"
export const INVOICE_COLUMN_ORDER_STORAGE_KEY = "kawave.invoices.column-order"

export const SORT_LABELS: Record<RegisterSortKey, string> = {
  date: "Date",
  due: "Due date",
  total: "Amount",
  customer: "Customer",
  number: "Number",
}

/** Direction names per key, ascending first. */
export const DIRECTION_LABELS: Record<RegisterSortKey, [string, string]> = {
  date: ["Oldest first", "Newest first"],
  due: ["Soonest first", "Latest first"],
  total: ["Smallest first", "Largest first"],
  customer: ["A to Z", "Z to A"],
  number: ["Lowest first", "Highest first"],
}

/** Display menu sort choices; returns have no due date or amount order. */
export function invoiceSortOptions(
  invoices: boolean
): RegisterSortOption<RegisterSortKey>[] {
  return INVOICE_SORT_KEYS.filter(
    (key) => invoices || (key !== "due" && key !== "total")
  ).map((key) => ({
    key,
    label: SORT_LABELS[key],
    directions: DIRECTION_LABELS[key],
    initial: key === "date" ? "desc" : "asc",
  }))
}

/** Every List column, in default order. */
export const INVOICE_COLUMN_IDS = [
  "number",
  "customer",
  "date",
  "due",
  "status",
  "payment",
  "outstanding",
  "total",
] as const
export type InvoiceColumn = (typeof INVOICE_COLUMN_IDS)[number]

/** Columns that exist for invoices only, never for returns. */
export const INVOICE_ONLY_COLUMNS: readonly InvoiceColumn[] = [
  "due",
  "payment",
  "outstanding",
]

/** Table columns a person may hide; number and total always show. */
export const OPTIONAL_INVOICE_COLUMNS = [
  { id: "customer", label: "Customer" },
  { id: "date", label: "Date" },
  { id: "due", label: "Due" },
  { id: "status", label: "Status" },
  { id: "payment", label: "Payment" },
  { id: "outstanding", label: "Still owed" },
] as const satisfies readonly RegisterColumnOption<InvoiceColumn>[]
export type OptionalInvoiceColumn =
  (typeof OPTIONAL_INVOICE_COLUMNS)[number]["id"]
export const OPTIONAL_INVOICE_COLUMN_IDS: readonly OptionalInvoiceColumn[] =
  OPTIONAL_INVOICE_COLUMNS.map((column) => column.id)

/** The hideable columns a view offers in Display. */
export function invoiceColumnOptions(
  invoices: boolean
): RegisterColumnOption<OptionalInvoiceColumn>[] {
  return OPTIONAL_INVOICE_COLUMNS.filter(
    (column) => invoices || !INVOICE_ONLY_COLUMNS.includes(column.id)
  )
}

const PAYMENT_LABELS: Record<InvoicePaymentFilter, string> = {
  open: "Open",
  overdue: "Overdue",
  paid: "Paid",
}

export function paymentFilterLabel(state: InvoicePaymentFilter) {
  return PAYMENT_LABELS[state]
}
