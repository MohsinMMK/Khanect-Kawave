import {
  Activity01Icon,
  CashierIcon,
  ChartColumnIcon,
  Clock01Icon,
  DeliveryReturn01Icon,
  Layers01Icon,
  HourglassIcon,
  MoneyReceive01Icon,
  Motorbike01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  UserAccountIcon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"

import type { OperationalReportKind, OperationalReportRow } from "@/lib/types"

/** One report a person may open from the Reports page. */
export type ReportKindDefinition = {
  value: OperationalReportKind
  label: string
  description: string
  icon: IconSvgElement
  /** Only books roles may open it. */
  booksOnly?: boolean
  /** Only shops that take delivery orders list it. */
  deliveryOnly?: boolean
  /** What one row is, for the empty state ("No sale lines yet"). */
  unit: string
  /** The money column the total line adds up, when there is one. */
  total?: keyof OperationalReportRow
}

/** Each report kind, in the order the Report menu lists them. */
export const REPORT_VIEWS: readonly ReportKindDefinition[] = [
  {
    value: "sales",
    label: "Sale lines",
    description: "Every item sold, sale by sale",
    icon: ShoppingCart01Icon,
    unit: "sale lines",
    total: "net_sales",
  },
  {
    value: "sales_by_item",
    label: "Sales by item",
    description: "Each item's sales added up, best sellers first",
    icon: ChartColumnIcon,
    unit: "items",
    total: "net_sales",
  },
  {
    value: "sales_by_section",
    label: "Sales by section",
    description: "Sales added up by menu section or category",
    icon: Layers01Icon,
    unit: "sections",
    total: "net_sales",
  },
  {
    value: "sales_by_hour",
    label: "Sales by hour",
    description: "Sales added up by the hour of the day",
    icon: Clock01Icon,
    unit: "hours",
    total: "net_sales",
  },
  {
    value: "sales_by_cashier",
    label: "Sales by cashier",
    description: "Sales added up by the staff member who took them",
    icon: UserAccountIcon,
    booksOnly: true,
    unit: "staff members",
    total: "net_sales",
  },
  {
    value: "sales_by_channel",
    label: "Sales by channel",
    description: "Delivery app sales, their commission and what is left",
    icon: Motorbike01Icon,
    deliveryOnly: true,
    unit: "channels",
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

/** The summary reports: one row per group, all groups at once. */
export const SUMMARY_REPORT_KINDS: ReadonlySet<OperationalReportKind> = new Set(
  [
    "sales_by_item",
    "sales_by_section",
    "sales_by_hour",
    "sales_by_cashier",
    "sales_by_channel",
  ]
)

export function reportView(kind: OperationalReportKind) {
  return REPORT_VIEWS.find((view) => view.value === kind) ?? REPORT_VIEWS[0]
}

/** Each report keeps its own saved views in this browser. */
export function reportViewsStorageKey(kind: OperationalReportKind) {
  return `kawave.reports.${kind}.views.v1`
}

/** How many rows one "Load more" fetches. */
export const REPORT_PAGE_SIZE = 50
