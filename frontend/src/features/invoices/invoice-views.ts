import { useCallback, useState } from "react"
import type { IconSvgElement } from "@hugeicons/react"
import {
  ArrowTurnBackwardIcon,
  PieChart01Icon,
  GridViewIcon,
  KanbanIcon,
  Layers01Icon,
  LeftToRightListBulletIcon,
  NoteEditIcon,
} from "@hugeicons/core-free-icons"

import type { RegisterSort, RegisterSortKey } from "@/lib/types"
import type { InvoicePaymentFilter, InvoiceView } from "./invoice-search"

export type InvoiceViewDefinition = {
  value: InvoiceView
  label: string
  /** One line in the + View picker. */
  description: string
  icon: IconSvgElement
}

/** Every register view, in picker order. */
export const INVOICE_VIEWS: readonly InvoiceViewDefinition[] = [
  {
    value: "list",
    label: "List",
    description: "Every invoice in a table",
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

export const DEFAULT_INVOICE_TABS: readonly InvoiceView[] = [
  "list",
  "board",
  "cards",
  "overview",
  "drafts",
  "returns",
]

export function invoiceViewDefinition(view: InvoiceView) {
  return INVOICE_VIEWS.find((item) => item.value === view) ?? INVOICE_VIEWS[0]
}

const STORAGE_KEY = "kawave.invoices.tabs"

function readTabs(): InvoiceView[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return [...DEFAULT_INVOICE_TABS]
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_INVOICE_TABS]
    const known = new Set(INVOICE_VIEWS.map((item) => item.value))
    const tabs = INVOICE_VIEWS.map((item) => item.value).filter(
      (value) => known.has(value) && parsed.includes(value)
    )
    return tabs.length ? tabs : [...DEFAULT_INVOICE_TABS]
  } catch {
    return [...DEFAULT_INVOICE_TABS]
  }
}

function writeTabs(tabs: readonly InvoiceView[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tabs))
  } catch {
    // Storage can be unavailable (private window); the tabs still work.
  }
}

/**
 * The viewer's own set of register tabs, kept in this browser only. Tabs
 * keep picker order; at least one always stays.
 */
export function useInvoiceTabs() {
  const [tabs, setTabs] = useState<InvoiceView[]>(readTabs)
  const update = useCallback((next: InvoiceView[]) => {
    const ordered = INVOICE_VIEWS.map((item) => item.value).filter((value) =>
      next.includes(value)
    )
    if (!ordered.length) return
    writeTabs(ordered)
    setTabs(ordered)
  }, [])
  const add = useCallback(
    (view: InvoiceView) => update([...tabs, view]),
    [tabs, update]
  )
  const remove = useCallback(
    (view: InvoiceView) => update(tabs.filter((value) => value !== view)),
    [tabs, update]
  )
  return { tabs, add, remove }
}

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

/** Table columns a person may hide; number, total and actions always show. */
export const OPTIONAL_INVOICE_COLUMNS = [
  { id: "customer", label: "Customer" },
  { id: "date", label: "Date" },
  { id: "due", label: "Due" },
  { id: "status", label: "Status" },
  { id: "payment", label: "Payment" },
  { id: "outstanding", label: "Still owed" },
] as const
export type OptionalInvoiceColumn =
  (typeof OPTIONAL_INVOICE_COLUMNS)[number]["id"]

export function sortLabel(sort: RegisterSort): string {
  const [key, direction] = sort.split("_") as [RegisterSortKey, string]
  return `${SORT_LABELS[key]}, ${DIRECTION_LABELS[key][direction === "asc" ? 0 : 1].toLocaleLowerCase()}`
}

const PAYMENT_LABELS: Record<InvoicePaymentFilter, string> = {
  open: "Open",
  overdue: "Overdue",
  paid: "Paid",
}

export function paymentFilterLabel(state: InvoicePaymentFilter) {
  return PAYMENT_LABELS[state]
}
