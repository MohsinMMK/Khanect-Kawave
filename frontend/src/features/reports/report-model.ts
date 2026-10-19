import {
  Activity01Icon,
  CashierIcon,
  DeliveryReturn01Icon,
  HourglassIcon,
  MoneyReceive01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
} from "@hugeicons/core-free-icons"

import type { RegisterColumnOption } from "@/components/register-display-menu"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import type { OperationalReportKind, OperationalReportRow } from "@/lib/types"

/** Each report kind is a view tab on the Reports page. */
export const REPORT_VIEWS: readonly (RegisterViewDefinition<OperationalReportKind> & {
  booksOnly?: boolean
  /** What one row is, for the total line ("Total: 12 sale lines"). */
  unit: string
  /** The money column the total line adds up, when there is one. */
  total?: keyof OperationalReportRow
})[] = [
  {
    value: "sales",
    label: "Sales by item",
    description: "What sold, where and for how much",
    icon: ShoppingCart01Icon,
    unit: "sale lines",
    total: "net_sales",
  },
  {
    value: "purchases",
    label: "Purchases",
    description: "What came in from suppliers",
    icon: ShoppingBag01Icon,
    booksOnly: true,
    unit: "purchase lines",
    total: "purchase_value",
  },
  {
    value: "returns",
    label: "Returns",
    description: "Items customers brought back",
    icon: DeliveryReturn01Icon,
    unit: "return lines",
    total: "net_return",
  },
  {
    value: "dues",
    label: "Money owed",
    description: "Open balances of customers and suppliers",
    icon: MoneyReceive01Icon,
    unit: "balances",
    total: "open_amount",
  },
  {
    value: "shifts",
    label: "Till history",
    description: "Each till from start cash to close",
    icon: CashierIcon,
    unit: "tills",
  },
  {
    value: "audit",
    label: "Activity log",
    description: "Who changed what and when",
    icon: Activity01Icon,
    booksOnly: true,
    unit: "changes",
  },
  {
    value: "stock_age",
    label: "Stock age & expiry",
    description: "Devices in stock by how long they have waited",
    icon: HourglassIcon,
    unit: "devices",
  },
]

export const REPORT_TABS_STORAGE_KEY = "kawave.reports.view-tabs"
export const REPORT_COLUMNS_STORAGE_KEY = "kawave.reports.hidden-columns"
export const REPORT_COLUMN_ORDER_STORAGE_KEY = "kawave.reports.column-order"

export function reportView(kind: OperationalReportKind) {
  return REPORT_VIEWS.find((view) => view.value === kind) ?? REPORT_VIEWS[0]
}

export function isReportKind(value: unknown): value is OperationalReportKind {
  return REPORT_VIEWS.some((view) => view.value === value)
}

/**
 * Every report's columns in their default order. Ids carry the report
 * (`sales.item`), so one stored set of hidden columns and one stored order
 * serve all reports. The first column of each report names the row and
 * cannot be hidden.
 */
const REPORT_COLUMN_SPECS: Record<
  OperationalReportKind,
  readonly (RegisterColumnOption<string> & { booksOnly?: boolean })[]
> = {
  sales: [
    { id: "sales.item", label: "Item" },
    { id: "sales.category", label: "Category" },
    { id: "sales.location", label: "Location" },
    { id: "sales.quantity", label: "Quantity" },
    { id: "sales.net", label: "Net sales" },
    { id: "sales.margin", label: "Margin", booksOnly: true },
  ],
  purchases: [
    { id: "purchases.item", label: "Item" },
    { id: "purchases.supplier", label: "Supplier" },
    { id: "purchases.location", label: "Location" },
    { id: "purchases.quantity", label: "Quantity" },
    { id: "purchases.value", label: "Purchase value" },
  ],
  returns: [
    { id: "returns.item", label: "Item" },
    { id: "returns.kind", label: "Return" },
    { id: "returns.location", label: "Location" },
    { id: "returns.quantity", label: "Quantity" },
    { id: "returns.net", label: "Net return" },
  ],
  dues: [
    { id: "dues.party", label: "Customer or supplier" },
    { id: "dues.status", label: "Status" },
    { id: "dues.due", label: "Due" },
    { id: "dues.open", label: "Still owed" },
  ],
  shifts: [
    { id: "shifts.staff", label: "Staff member" },
    { id: "shifts.status", label: "Status" },
    { id: "shifts.opening", label: "Start cash" },
    { id: "shifts.expected", label: "Should be" },
    { id: "shifts.variance", label: "Difference" },
  ],
  audit: [
    { id: "audit.action", label: "What changed" },
    { id: "audit.actor", label: "Who" },
    { id: "audit.entity", label: "Record" },
    { id: "audit.occurred", label: "When" },
  ],
  stock_age: [
    { id: "stock_age.item", label: "Device" },
    { id: "stock_age.location", label: "Location" },
    { id: "stock_age.age", label: "Age" },
    { id: "stock_age.expiry", label: "Expiry" },
    { id: "stock_age.cost", label: "Current cost", booksOnly: true },
  ],
}

export const REPORT_COLUMN_IDS: readonly string[] = Object.values(
  REPORT_COLUMN_SPECS
).flatMap((specs) => specs.map((spec) => spec.id))

export const OPTIONAL_REPORT_COLUMN_IDS: readonly string[] = Object.values(
  REPORT_COLUMN_SPECS
).flatMap((specs) => specs.slice(1).map((spec) => spec.id))

/** The columns one report shows this viewer, before hiding and order. */
export function reportColumnSpecs(kind: OperationalReportKind, books: boolean) {
  return REPORT_COLUMN_SPECS[kind].filter((spec) => books || !spec.booksOnly)
}
