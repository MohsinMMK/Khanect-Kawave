import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CardExchange01Icon,
  CheckmarkCircle02Icon,
  Invoice01Icon,
  Money03Icon,
  Note01Icon,
  ShoppingBag01Icon,
  UserAccountIcon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import { recordLink } from "@/components/database/database-links-model"
import { propertyColumn } from "@/components/database/database-property"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  viewRules,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseSort,
  type DatabaseView,
} from "@/components/database/database-model"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import {
  anyOfValues,
  columnServerRules,
  dayRangeOfRules,
  firstSort,
  intersectRanges,
} from "@/components/database/database-server-rules"
import type {
  RegisterRecordStatus,
  RegisterSortDirection,
  TradeInDocumentLink,
  TradeInRegisterRow,
  TradeInSortKey,
} from "@/lib/api-registers"
import { formatMoney } from "@/lib/money"
import { formatBusinessDate, shopToday } from "@/lib/shop-time"

/*
 * The Trade-ins register as a shared database (DESIGN.md "Database views"):
 * its columns, the Status and Date filters, the Status board and the views
 * it starts with. A saved trade-in is a posted purchase and sale, so every
 * cell only shows; it changes only when it is cancelled. The Status and
 * Date chips, the search and the first sort key go to the server (`GET
 * /api/trade-ins`), and so do typed Date rules (as a date range) and
 * a Status rule that leaves one status; the rows are tested again against
 * every Status and Date rule. Rules on other columns narrow the loaded
 * rows only.
 */

export const TRADE_IN_VIEWS_STORAGE_KEY = "kawave.trade-ins.views.v1"

const RECORD_STATUSES: readonly RegisterRecordStatus[] = ["posted", "cancelled"]

const TRADE_IN_STATUS_OPTIONS: readonly DatabaseOption[] = [
  { value: "posted", label: "Saved", tone: "success" },
  { value: "cancelled", label: "Cancelled", tone: "destructive" },
]

/** The Date filter's ranges, counted in the shop's own days. */
const DATE_PRESETS = [
  "today",
  "last-7-days",
  "last-30-days",
  "this-month",
  "last-month",
  "this-year",
] as const

type DatePreset = (typeof DATE_PRESETS)[number]

const DATE_OPTIONS: readonly DatabaseOption[] = [
  { value: "today", label: "Today" },
  { value: "last-7-days", label: "Last 7 days" },
  { value: "last-30-days", label: "Last 30 days" },
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "this-year", label: "This year" },
]

const SECONDARY_COLUMNS = ["note", "staff"]
// The card's subtitle already names the customer.
const CARD_HIDDEN = [
  ...SECONDARY_COLUMNS,
  "number",
  "party",
  "bought",
  "sold",
  "status",
]

export const DEFAULT_TRADE_IN_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All trade-ins",
    layout: "table",
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: CARD_HIDDEN,
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "status",
    hidden: CARD_HIDDEN,
  }),
  makeView({
    id: "cancelled",
    name: "Cancelled",
    layout: "table",
    filters: { status: ["cancelled"] },
    hidden: SECONDARY_COLUMNS,
  }),
]

/** Columns the server sorts by, keyed by column id. */
const SORT_COLUMNS: Record<string, TradeInSortKey> = {
  number: "number",
  date: "date",
  party: "party",
  value: "value",
}

type TradeInSort = `${TradeInSortKey}_${RegisterSortDirection}`

function tradeInSortOf(sort: DatabaseSort | null): TradeInSort {
  const key = sort ? SORT_COLUMNS[sort.column] : undefined
  return key && sort ? `${key}_${sort.dir}` : "date_desc"
}

/** What the register asks the server for. */
export type TradeInQuery = {
  status?: RegisterRecordStatus
  /** Inclusive shop business dates, `YYYY-MM-DD`. */
  from?: string
  to?: string
  search: string
  sort: TradeInSort
}

/** The server query a view and the settled search ask for. */
export function tradeInQueryOf(
  view: DatabaseView,
  settledSearch: string,
  today: string = shopToday()
): TradeInQuery {
  const chosen = view.filters
  const rules = viewRules(view)
  const preset = DATE_PRESETS.find((value) => value === chosen.date?.[0])
  const range = intersectRanges(
    preset ? dateRange(preset, today) : {},
    dayRangeOfRules(columnServerRules(rules, "date"), today)
  )
  const ruledStatus = anyOfValues(columnServerRules(rules, "status"))
  const status =
    chosen.status?.[0] ??
    (ruledStatus?.length === 1 ? ruledStatus[0] : undefined)
  return {
    status: RECORD_STATUSES.find((value) => value === status),
    ...(range.from ? { from: range.from } : {}),
    ...(range.to ? { to: range.to } : {}),
    search: settledSearch,
    sort: tradeInSortOf(firstSort(view)),
  }
}

function parseDay(day: string) {
  const [year, month, date] = day.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, date))
}

function formatDay(day: Date) {
  return day.toISOString().slice(0, 10)
}

function addDays(day: string, days: number) {
  const next = parseDay(day)
  next.setUTCDate(next.getUTCDate() + days)
  return formatDay(next)
}

/** A preset as inclusive business dates ending on or before `today`. */
export function dateRange(
  preset: DatePreset,
  today: string
): { from: string; to: string } {
  const day = parseDay(today)
  const year = day.getUTCFullYear()
  const month = day.getUTCMonth()
  switch (preset) {
    case "today":
      return { from: today, to: today }
    case "last-7-days":
      return { from: addDays(today, -6), to: today }
    case "last-30-days":
      return { from: addDays(today, -29), to: today }
    case "this-month":
      return { from: formatDay(new Date(Date.UTC(year, month, 1))), to: today }
    case "last-month":
      return {
        from: formatDay(new Date(Date.UTC(year, month - 1, 1))),
        to: formatDay(new Date(Date.UTC(year, month, 0))),
      }
    case "this-year":
      return { from: formatDay(new Date(Date.UTC(year, 0, 1))), to: today }
  }
}

export function tradeInFilters(): DatabaseFilter[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      anyLabel: "Any status",
      options: TRADE_IN_STATUS_OPTIONS,
    },
    {
      id: "date",
      label: "Date",
      icon: Calendar03Icon,
      anyLabel: "Any date",
      options: DATE_OPTIONS,
    },
  ]
}

const STATUS_LOCKED = "A trade-in's status changes only when it is cancelled"

export function tradeInGroups(): DatabaseGroup<TradeInRegisterRow>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: TRADE_IN_STATUS_OPTIONS,
      of: (row) => row.status,
      locked: STATUS_LOCKED,
    },
  ]
}

export function partyText(row: TradeInRegisterRow) {
  if (row.party_name) return row.party_name
  return row.party_id ? "Customer unavailable" : "—"
}

/**
 * The note typed when saving. Trade-ins saved without one used to store
 * “trade-in offset”; that placeholder shows as no note.
 */
export function tradeInNote(row: Pick<TradeInRegisterRow, "memo">) {
  const note = row.memo.trim()
  return note.toLocaleLowerCase() === "trade-in offset" ? "" : note
}

export function itemsText(link: TradeInDocumentLink) {
  return link.items.join(", ")
}

function tradeInTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={CardExchange01Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

/** Every Trade-ins column; a saved trade-in never changes in place. */
export function tradeInColumns(): DatabaseColumn<TradeInRegisterRow>[] {
  return [
    {
      id: "number",
      type: "identifier",
      label: "Trade-in",
      icon: CardExchange01Icon,
      width: 200,
      title: true,
      sortable: true,
      value: (row) => row.doc_number,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {tradeInTile()}
          <DatabaseTextCell
            title
            value={row.doc_number}
            label="Trade-in"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "date",
      type: "date",
      // The list endpoint takes a date range (`date_from`, `date_to`).
      serverFilter: true,
      label: "Date",
      icon: Calendar03Icon,
      width: 150,
      sortable: true,
      filter: "date",
      value: (row) => row.transaction_date,
      preview: (row) => formatBusinessDate(row.transaction_date),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {formatBusinessDate(row.transaction_date)}
        </DatabaseReadCell>
      ),
    },
    propertyColumn<TradeInRegisterRow>({
      type: "relation",
      id: "party",
      label: "Customer",
      icon: UserCircleIcon,
      width: 200,
      sortable: true,
      read: (row) => recordLink("customer", row.party_id, partyText(row)),
    }),
    {
      id: "value",
      type: "money",
      label: "Trade-in value",
      icon: Money03Icon,
      width: 160,
      numeric: true,
      money: true,
      // A cancelled trade-in bought nothing: it stays out of Sum and Average.
      inCalc: (row) => row.status !== "cancelled",
      sortable: true,
      format: (value) => formatMoney(String(value)),
      value: (row) => Number(row.value),
      preview: (row) => <MoneyText value={row.value} />,
      cell: (row) => (
        <DatabaseReadCell numeric>
          <MoneyText value={row.value} />
        </DatabaseReadCell>
      ),
    },
    {
      id: "bought",
      type: "text",
      label: "Bought",
      icon: ShoppingBag01Icon,
      width: 240,
      value: (row) => itemsText(row.purchase),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{itemsText(row.purchase)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "sold",
      type: "text",
      label: "Sold",
      icon: Invoice01Icon,
      width: 240,
      value: (row) => itemsText(row.sale),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{itemsText(row.sale)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "note",
      type: "text",
      label: "Note",
      icon: Note01Icon,
      width: 240,
      value: (row) => tradeInNote(row),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{tradeInNote(row)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "staff",
      type: "text",
      label: "Saved by",
      icon: UserAccountIcon,
      width: 170,
      value: (row) => row.staff_name,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{row.staff_name}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "status",
      type: "status",
      options: TRADE_IN_STATUS_OPTIONS,
      serverFilter: true,
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 150,
      filter: "status",
      group: "status",
      hint: STATUS_LOCKED,
      value: (row) => row.status,
      preview: (row) => (row.status === "cancelled" ? "Cancelled" : "Saved"),
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.status}
          label="Status"
          options={TRADE_IN_STATUS_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
  ]
}

/** How a trade-in reads on a card or a list row. */
export function tradeInFace(row: TradeInRegisterRow): DatabaseFace {
  return {
    title: row.doc_number,
    leading: tradeInTile(),
    subtitle: partyText(row),
    muted: row.status === "cancelled",
  }
}

/** The name screen readers give a row ("Select TI-0004, Sara Ali"). */
export function tradeInRowLabel(row: TradeInRegisterRow) {
  return `${row.doc_number}, ${partyText(row)}`
}
