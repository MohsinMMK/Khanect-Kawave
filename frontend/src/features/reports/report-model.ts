import {
  Activity01Icon,
  CashierIcon,
  DeliveryReturn01Icon,
  HourglassIcon,
  MoneyReceive01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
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
  /** What one row is, for the empty state ("No sale lines yet"). */
  unit: string
  /** The money column the total line adds up, when there is one. */
  total?: keyof OperationalReportRow
}

/** Each report kind, in the order the Report menu lists them. */
export const REPORT_VIEWS: readonly ReportKindDefinition[] = [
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

export function reportView(kind: OperationalReportKind) {
  return REPORT_VIEWS.find((view) => view.value === kind) ?? REPORT_VIEWS[0]
}

/** Each report keeps its own saved views in this browser. */
export function reportViewsStorageKey(kind: OperationalReportKind) {
  return `kawave.reports.${kind}.views.v1`
}

/** How many rows one "Load more" fetches. */
export const REPORT_PAGE_SIZE = 50
