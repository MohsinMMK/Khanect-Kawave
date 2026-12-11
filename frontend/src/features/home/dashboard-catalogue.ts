import {
  Alert02Icon,
  Activity01Icon,
  ChartHistogramIcon,
  ChartLineData01Icon,
  Clock01Icon,
  Invoice01Icon,
  Money03Icon,
  PackageIcon,
  PieChartIcon,
  QuoteDownIcon,
  SmartPhone01Icon,
  UserGroupIcon,
  Wallet01Icon,
  Analytics01Icon,
  File02Icon,
  ChartBarLineIcon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"

import type { MessageKey } from "@/lib/i18n/i18n"
import type { DashboardCardKind } from "./dashboard-layout"

export type CardGroup = "figure" | "chart" | "list"

/** A card's period choices, shown as a small switch on the card. */
export type CardPeriod = { value: string; label: MessageKey }

export type CardDefinition = {
  kind: DashboardCardKind
  group: CardGroup
  title: MessageKey
  description: MessageKey
  icon: IconSvgElement
  size: { w: number; h: number }
  periods?: readonly CardPeriod[]
  defaultPeriod?: string
  /** Only the owner and accountant may see it (the server says the same). */
  booksOnly?: boolean
}

const MONTHS: readonly CardPeriod[] = [
  { value: "3m", label: "dashboard.period.3m" },
  { value: "6m", label: "dashboard.period.6m" },
  { value: "12m", label: "dashboard.period.12m" },
]
const DAYS: readonly CardPeriod[] = [
  { value: "7d", label: "dashboard.period.7d" },
  { value: "30d", label: "dashboard.period.30d" },
]
const TODAY_OR_WEEK: readonly CardPeriod[] = [
  { value: "today", label: "dashboard.period.today" },
  { value: "7d", label: "dashboard.period.7d" },
]

/** Every card the Dashboard offers, in the Add card sheet's order. */
export const CARD_CATALOGUE: readonly CardDefinition[] = [
  {
    kind: "sales_today",
    group: "figure",
    title: "dashboard.card.salesToday",
    description: "dashboard.card.salesToday.about",
    icon: Money03Icon,
    size: { w: 3, h: 2 },
  },
  {
    kind: "collected_month",
    group: "figure",
    title: "dashboard.card.collectedMonth",
    description: "dashboard.card.collectedMonth.about",
    icon: Wallet01Icon,
    size: { w: 3, h: 2 },
  },
  {
    kind: "owed",
    group: "figure",
    title: "dashboard.card.owed",
    description: "dashboard.card.owed.about",
    icon: Invoice01Icon,
    size: { w: 3, h: 2 },
  },
  {
    kind: "overdue",
    group: "figure",
    title: "dashboard.card.overdue",
    description: "dashboard.card.overdue.about",
    icon: Alert02Icon,
    size: { w: 3, h: 2 },
  },
  {
    kind: "stock_value",
    group: "figure",
    title: "dashboard.card.stockValue",
    description: "dashboard.card.stockValue.about",
    icon: PackageIcon,
    size: { w: 3, h: 2 },
    booksOnly: true,
  },
  {
    kind: "open_quotes",
    group: "figure",
    title: "dashboard.card.openQuotes",
    description: "dashboard.card.openQuotes.about",
    icon: QuoteDownIcon,
    size: { w: 3, h: 2 },
  },
  {
    kind: "devices_in_stock",
    group: "figure",
    title: "dashboard.card.devices",
    description: "dashboard.card.devices.about",
    icon: SmartPhone01Icon,
    size: { w: 3, h: 2 },
  },
  {
    kind: "sales_collected",
    group: "chart",
    title: "dashboard.card.salesCollected",
    description: "dashboard.card.salesCollected.about",
    icon: ChartLineData01Icon,
    size: { w: 8, h: 4 },
    periods: MONTHS,
    defaultPeriod: "12m",
  },
  {
    kind: "payment_mix",
    group: "chart",
    title: "dashboard.card.paymentMix",
    description: "dashboard.card.paymentMix.about",
    icon: PieChartIcon,
    size: { w: 4, h: 4 },
  },
  {
    kind: "sales_by_hour",
    group: "chart",
    title: "dashboard.card.byHour",
    description: "dashboard.card.byHour.about",
    icon: ChartHistogramIcon,
    size: { w: 6, h: 4 },
    periods: TODAY_OR_WEEK,
    defaultPeriod: "7d",
  },
  {
    kind: "top_items",
    group: "chart",
    title: "dashboard.card.topItems",
    description: "dashboard.card.topItems.about",
    icon: ChartBarLineIcon,
    size: { w: 6, h: 4 },
    periods: DAYS,
    defaultPeriod: "30d",
  },
  {
    kind: "sales_by_staff",
    group: "chart",
    title: "dashboard.card.byStaff",
    description: "dashboard.card.byStaff.about",
    icon: UserGroupIcon,
    size: { w: 6, h: 4 },
    periods: DAYS,
    defaultPeriod: "30d",
    booksOnly: true,
  },
  {
    kind: "owed_by_age",
    group: "chart",
    title: "dashboard.card.byAge",
    description: "dashboard.card.byAge.about",
    icon: Analytics01Icon,
    size: { w: 12, h: 2 },
  },
  {
    kind: "overdue_invoices",
    group: "list",
    title: "dashboard.card.overdueInvoices",
    description: "dashboard.card.overdueInvoices.about",
    icon: File02Icon,
    size: { w: 4, h: 6 },
  },
  {
    kind: "running_low",
    group: "list",
    title: "dashboard.card.runningLow",
    description: "dashboard.card.runningLow.about",
    icon: Clock01Icon,
    size: { w: 4, h: 6 },
    booksOnly: true,
  },
  {
    kind: "recent_activity",
    group: "list",
    title: "dashboard.card.activity",
    description: "dashboard.card.activity.about",
    icon: Activity01Icon,
    size: { w: 4, h: 6 },
    booksOnly: true,
  },
]

const BY_KIND = new Map(CARD_CATALOGUE.map((card) => [card.kind, card]))

export function cardDefinition(kind: DashboardCardKind): CardDefinition {
  return BY_KIND.get(kind)!
}

/** Whether a person in this role may see a kind of card. */
export function cardAllowed(kind: DashboardCardKind, books: boolean) {
  return books || !cardDefinition(kind).booksOnly
}
