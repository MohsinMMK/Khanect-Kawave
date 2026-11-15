import { HugeiconsIcon } from "@hugeicons/react"
import {
  Building03Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  LeftToRightListBulletIcon,
  Money03Icon,
  Note01Icon,
  PackageReceiveIcon,
  Task01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import { customPropertyQueryOf } from "@/components/database/database-custom-properties"
import { recordKindColumns } from "@/components/database/database-kinds"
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
import {
  databaseTone,
  statusOptions,
} from "@/components/database/database-status"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import type { CustomPropertyQuery } from "@/lib/custom-properties"
import {
  anyOfValues,
  columnServerRules,
  firstSort,
} from "@/components/database/database-server-rules"
import { formatCount, formatMoney } from "@/lib/money"
import { formatPostedOn } from "@/lib/posted-on"
import { statusTone } from "@/lib/status-tones"
import type { Party, PurchaseOrderSummary } from "@/lib/types"

import {
  DEFAULT_ORDER_SORT,
  orderStatusLabel,
  receivingLabel,
  type OrderRegisterView,
  type OrderSort,
  type OrderSortKey,
  type PurchaseOrdersSearch,
} from "./purchase-order-search"

/*
 * The Purchase orders register as a shared database (DESIGN.md "Database
 * views"): its columns, the Status and Supplier filters, the Status board
 * and the views it starts with. An order changes only in its own page: a
 * draft's supplier, reference and lines in the order sheet, its status by
 * confirming, cancelling or discarding it, and its receiving by receiving
 * stock (a stock document). So every cell only shows and the board is
 * locked. The Status and Supplier chips, the search and the first sort
 * key go to the server (`GET /api/purchase-orders/page`), and so does a
 * typed Status rule that leaves one status; the rows are tested again
 * against every Status rule. Rules on other columns narrow the loaded
 * rows only. A view keeps them in this browser.
 */

type Row = PurchaseOrderSummary

export const PURCHASE_ORDER_VIEWS_STORAGE_KEY =
  "kawave.purchase-orders.views.v1"

/** The CSV and PDF name, as the old register's Download used. */
export const PURCHASE_ORDER_DOWNLOAD_NAME = "Purchase orders"

/* ------------------------------------------------------------------------ */
/* Statuses                                                                  */
/* ------------------------------------------------------------------------ */

type OrderStatus = Row["status"]
type ReceiptStatus = Row["receipt_status"]
/** What the server's `status` filter accepts. */
type PurchaseOrderStatusFilter = Exclude<OrderRegisterView, "all">

const ORDER_STATUSES: readonly OrderStatus[] = [
  "draft",
  "confirmed",
  "cancelled",
]

const RECEIPT_STATUSES: readonly ReceiptStatus[] = [
  "not_received",
  "partially_received",
  "fully_received",
]

/** An order's own status, as its chip and the Status board's lanes. */
const PURCHASE_ORDER_STATUS_OPTIONS: readonly DatabaseOption[] = statusOptions(
  "order",
  ORDER_STATUSES,
  (status) => orderStatusLabel(status as OrderStatus)
)

/** How much of a confirmed order has arrived, as its chip. */
const PURCHASE_ORDER_RECEIVING_OPTIONS: readonly DatabaseOption[] =
  statusOptions("receiving", RECEIPT_STATUSES, (status) =>
    receivingLabel(status as ReceiptStatus)
  )

/**
 * The Status filter: the order's status, plus how much of a confirmed
 * order has arrived. Confirmed covers every confirmed order, received or
 * not, as the old Confirmed tab did.
 */
const STATUS_FILTER_OPTIONS: readonly DatabaseOption[] = [
  {
    value: "draft",
    label: "Draft",
    tone: databaseTone(statusTone("order", "draft")),
  },
  {
    value: "confirmed",
    label: "Confirmed",
    tone: databaseTone(statusTone("order", "confirmed")),
  },
  {
    value: "partial",
    label: "Partly received",
    tone: databaseTone(statusTone("receiving", "partially_received")),
  },
  {
    value: "received",
    label: "Received",
    tone: databaseTone(statusTone("receiving", "fully_received")),
  },
  {
    value: "cancelled",
    label: "Cancelled",
    tone: databaseTone(statusTone("order", "cancelled")),
  },
]

const STATUS_FILTER_VALUES = STATUS_FILTER_OPTIONS.map(
  (option) => option.value as PurchaseOrderStatusFilter
)

/** A draft or cancelled order has nothing to receive, so it shows none. */
function receivingShown(row: Row) {
  return row.status === "confirmed" || row.receipt_status !== "not_received"
}

/* ------------------------------------------------------------------------ */
/* Views                                                                     */
/* ------------------------------------------------------------------------ */

const SECONDARY_COLUMNS = ["reference"]
// The card's subtitle already names the supplier.
const CARD_HIDDEN = [...SECONDARY_COLUMNS, "supplier", "lines", "updated"]

/**
 * The old register's default tabs (All orders, Drafts, Confirmed,
 * Received), then List and a Status board. Partly received and Cancelled
 * were tabs a person could add; they are the Status filter's choices now.
 */
export const DEFAULT_PURCHASE_ORDER_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All orders",
    layout: "table",
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "draft",
    name: "Drafts",
    layout: "table",
    filters: { status: ["draft"] },
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "confirmed",
    name: "Confirmed",
    layout: "table",
    filters: { status: ["confirmed"] },
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "received",
    name: "Received",
    layout: "table",
    filters: { status: ["received"] },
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
    hidden: [...CARD_HIDDEN, "status"],
  }),
]

/* ------------------------------------------------------------------------ */
/* Server query                                                              */
/* ------------------------------------------------------------------------ */

/** Columns the server sorts by, keyed by column id. */
const SORT_COLUMNS: Record<string, OrderSortKey> = {
  order: "number",
  supplier: "supplier",
  updated: "updated",
  total: "total",
}

/** Last changed first when nothing sorts, as the register always opened. */
export function purchaseOrderSortOf(sort: DatabaseSort | null): OrderSort {
  const key = sort ? SORT_COLUMNS[sort.column] : undefined
  return key && sort ? `${key}_${sort.dir}` : DEFAULT_ORDER_SORT
}

/**
 * What the register asks `fetchPurchaseOrderPage` for, without `offset`
 * and `limit`: the same filter the old register built from the URL.
 */
export type PurchaseOrderQuery = {
  status?: PurchaseOrderStatusFilter
  supplier_id?: string
  search?: string
  sort: OrderSort
} & CustomPropertyQuery

/**
 * The view's Status choice, if it is one the server knows: the chip, else
 * the one status the typed Status rules leave.
 */
function purchaseOrderStatusOf(
  view: DatabaseView
): PurchaseOrderStatusFilter | undefined {
  const chip = STATUS_FILTER_VALUES.find(
    (status) => status === view.filters.status?.[0]
  )
  if (chip) return chip
  const ruled = anyOfValues(columnServerRules(viewRules(view), "status"))
  return ruled?.length === 1
    ? STATUS_FILTER_VALUES.find((status) => status === ruled[0])
    : undefined
}

/** The server query a view and the settled search ask for. */
export function purchaseOrderQueryOf(
  view: DatabaseView,
  settledSearch: string,
  /** The view's columns with the shop's own; none by default. */
  columns: readonly DatabaseColumn<Row>[] = []
): PurchaseOrderQuery {
  return {
    status: purchaseOrderStatusOf(view),
    supplier_id: view.filters.supplier?.[0] || undefined,
    search: settledSearch.trim() || undefined,
    sort: purchaseOrderSortOf(firstSort(view)),
    ...customPropertyQueryOf(view, columns),
  }
}

/**
 * One Status board lane's server query, or null when the view's Status
 * filter leaves that lane empty. Lanes split by the order's own status,
 * which the server filters exactly, so no order sits in two lanes. Partly
 * received and received orders are all confirmed (an order with stock
 * received cannot be cancelled), so those choices keep only the Confirmed
 * lane, still asking for that receiving.
 */
export function purchaseOrderLaneQueryOf(
  query: PurchaseOrderQuery,
  lane: string
): PurchaseOrderQuery | null {
  const status = ORDER_STATUSES.find((value) => value === lane)
  if (!status) return null
  if (!query.status) return { ...query, status }
  if (query.status === "partial" || query.status === "received")
    return status === "confirmed" ? query : null
  return query.status === status ? query : null
}

/** A row the view's filters would keep, to place a just-saved order. */
export function purchaseOrderRowMatches(query: PurchaseOrderQuery) {
  return (row: Row) => {
    if (query.supplier_id && row.supplier_id !== query.supplier_id) return false
    switch (query.status) {
      case undefined:
        return true
      case "partial":
        return row.receipt_status === "partially_received"
      case "received":
        return row.receipt_status === "fully_received"
      default:
        return row.status === query.status
    }
  }
}

/* ------------------------------------------------------------------------ */
/* Old links                                                                 */
/* ------------------------------------------------------------------------ */

const SORT_KEY_COLUMNS: Record<OrderSortKey, string> = {
  number: "order",
  supplier: "supplier",
  updated: "updated",
  total: "total",
}

/** The view sort an old `sort=` asks for; the default sort is none. */
export function purchaseOrderSortFromSearch(
  sort: OrderSort | undefined
): DatabaseSort | null {
  if (!sort || sort === DEFAULT_ORDER_SORT) return null
  const cut = sort.lastIndexOf("_")
  const key = sort.slice(0, cut) as OrderSortKey
  const dir = sort.slice(cut + 1) === "asc" ? "asc" : "desc"
  return { column: SORT_KEY_COLUMNS[key], dir }
}

/** The view, filters and sort an old link asks for, applied once. */
type PurchaseOrderLegacyRequest = {
  view: string
  filters: Record<string, string[]>
  sort: DatabaseSort | null
}

/**
 * What an old `/purchase-orders?status=…&supplier=…&sort=…&page=…` link
 * asks for, or undefined when it asks for nothing. A status with its own
 * default view opens that view; Partly received and Cancelled open All
 * orders with the Status filter set. `page` has no meaning with Load more
 * and is dropped. The page applies this once and then clears those params.
 */
export function purchaseOrderLegacyRequest(
  search: Pick<PurchaseOrdersSearch, "status" | "supplier" | "sort" | "page">,
  views: readonly DatabaseView[] = DEFAULT_PURCHASE_ORDER_VIEWS
): PurchaseOrderLegacyRequest | undefined {
  if (!search.status && !search.supplier && !search.sort && !search.page)
    return undefined
  const own = search.status
    ? views.find(
        (view) =>
          view.layout === "table" &&
          view.filters.status?.length === 1 &&
          view.filters.status[0] === search.status &&
          !view.filters.supplier?.length
      )
    : undefined
  const filters: Record<string, string[]> = {}
  if (search.status && !own) filters.status = [search.status]
  if (search.supplier) filters.supplier = [search.supplier]
  return {
    view: own?.id ?? "all",
    filters,
    sort: purchaseOrderSortFromSearch(search.sort),
  }
}

/* ------------------------------------------------------------------------ */
/* Filters and groups                                                        */
/* ------------------------------------------------------------------------ */

/**
 * The Supplier filter's choices: every supplier, inactive ones too, plus
 * any supplier named on a loaded order, by name.
 */
export function purchaseOrderSupplierOptions(
  parties: readonly Pick<Party, "id" | "display_name" | "is_supplier">[],
  rows: readonly Pick<Row, "supplier_id" | "supplier_name">[]
): DatabaseOption[] {
  const byId = new Map<string, string>()
  for (const party of parties)
    if (party.is_supplier) byId.set(party.id, party.display_name)
  for (const row of rows)
    if (!byId.has(row.supplier_id)) byId.set(row.supplier_id, row.supplier_name)
  return Array.from(byId, ([value, label]) => ({ value, label })).sort(
    (left, right) =>
      left.label.localeCompare(right.label, undefined, { sensitivity: "base" })
  )
}

export function purchaseOrderFilters(
  supplierOptions: readonly DatabaseOption[]
): DatabaseFilter[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      anyLabel: "Any status",
      options: STATUS_FILTER_OPTIONS,
    },
    {
      id: "supplier",
      label: "Supplier",
      icon: Building03Icon,
      anyLabel: "All suppliers",
      options: supplierOptions,
    },
  ]
}

const STATUS_LOCKED =
  "An order's status changes when it is confirmed, cancelled or discarded on its page"

const RECEIVING_HINT = "Receiving follows the stock received against the order"

export function purchaseOrderGroups(): DatabaseGroup<Row>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: PURCHASE_ORDER_STATUS_OPTIONS,
      of: (row) => row.status,
      locked: STATUS_LOCKED,
    },
  ]
}

/* ------------------------------------------------------------------------ */
/* Empty words                                                               */
/* ------------------------------------------------------------------------ */

const EMPTY_VIEW_WORDS: Record<
  OrderRegisterView,
  { title: string; description: string }
> = {
  all: {
    title: "No purchase orders yet",
    description: "Create a draft to plan an order from a supplier.",
  },
  draft: {
    title: "No drafts",
    description: "Orders still being prepared appear here.",
  },
  confirmed: {
    title: "No confirmed orders",
    description: "Orders confirmed with the supplier appear here.",
  },
  partial: {
    title: "No partly received orders",
    description: "Orders with some stock received appear here.",
  },
  received: {
    title: "No received orders",
    description: "Orders with all stock received appear here.",
  },
  cancelled: {
    title: "No cancelled orders",
    description: "Cancelled orders appear here.",
  },
}

/**
 * The empty register's words. A search or a supplier is a miss; a status
 * alone is the view's own empty words, so it never reads as a search miss.
 */
export function purchaseOrderEmptyWords(query: PurchaseOrderQuery): {
  title: string
  description: string
  filtered: boolean
} {
  if (query.search || query.supplier_id)
    return {
      title: "No matching orders",
      description: "Try another search or supplier.",
      filtered: true,
    }
  return { ...EMPTY_VIEW_WORDS[query.status ?? "all"], filtered: false }
}

/* ------------------------------------------------------------------------ */
/* Columns and face                                                          */
/* ------------------------------------------------------------------------ */

function orderTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon icon={Task01Icon} aria-hidden="true" className="size-4" />
    </IconTile>
  )
}

/**
 * Every Purchase orders column, in the old register's order. Each only
 * shows; values are the words the old table showed, so a download reads
 * as it did.
 */
export function purchaseOrderColumns(): DatabaseColumn<Row>[] {
  return recordKindColumns("purchase_order", [
    {
      id: "order",
      type: "identifier",
      label: "Order",
      icon: Task01Icon,
      width: 200,
      title: true,
      sortable: true,
      value: (row) => row.order_number,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {orderTile()}
          <DatabaseTextCell
            title
            value={row.order_number}
            label="Order"
            wrapped={wrapped}
          />
        </span>
      ),
    },
    propertyColumn<Row>({
      type: "relation",
      id: "supplier",
      label: "Supplier",
      icon: Building03Icon,
      width: 220,
      sortable: true,
      filter: "supplier",
      read: (row) => recordLink("supplier", row.supplier_id, row.supplier_name),
    }),
    {
      id: "status",
      type: "status",
      options: PURCHASE_ORDER_STATUS_OPTIONS,
      filterValue: (row) => row.status,
      serverFilter: true,
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 150,
      filter: "status",
      group: "status",
      hint: STATUS_LOCKED,
      value: (row) => orderStatusLabel(row.status),
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.status}
          label="Status"
          options={PURCHASE_ORDER_STATUS_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "receiving",
      type: "status",
      options: PURCHASE_ORDER_RECEIVING_OPTIONS,
      filterValue: (row) => (receivingShown(row) ? row.receipt_status : ""),
      label: "Receiving",
      icon: PackageReceiveIcon,
      width: 170,
      hint: RECEIVING_HINT,
      value: (row) =>
        receivingShown(row) ? receivingLabel(row.receipt_status) : null,
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={receivingShown(row) ? row.receipt_status : ""}
          label="Receiving"
          options={PURCHASE_ORDER_RECEIVING_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "lines",
      type: "number",
      label: "Lines",
      icon: LeftToRightListBulletIcon,
      width: 110,
      numeric: true,
      format: (value) => formatCount(value),
      value: (row) => row.line_count,
      preview: (row) => formatCount(row.line_count),
      cell: (row) => (
        <DatabaseReadCell numeric>
          {formatCount(row.line_count)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "reference",
      type: "text",
      label: "Supplier reference",
      icon: Note01Icon,
      width: 200,
      value: (row) => row.supplier_reference,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{row.supplier_reference}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "updated",
      type: "date",
      label: "Last changed",
      icon: Clock01Icon,
      width: 170,
      sortable: true,
      // The value is the words a download reads; rules and sorting read
      // the time itself.
      compare: (a, b) => a.updated_at.localeCompare(b.updated_at),
      filterValue: (row) => row.updated_at,
      value: (row) => formatPostedOn(row.updated_at),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {formatPostedOn(row.updated_at)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "total",
      type: "money",
      label: "Total",
      icon: Money03Icon,
      width: 140,
      numeric: true,
      money: true,
      // A cancelled order commits no spend: it stays out of Sum and Average.
      inCalc: (row) => row.status !== "cancelled",
      sortable: true,
      format: (value) => formatMoney(String(value)),
      value: (row) => Number(row.total),
      preview: (row) => <MoneyText value={row.total} />,
      cell: (row) => (
        <DatabaseReadCell numeric>
          <MoneyText value={row.total} />
        </DatabaseReadCell>
      ),
    },
  ])
}

/** A cancelled order reads as finished. */
export function purchaseOrderMuted(row: Row) {
  return row.status === "cancelled"
}

/** How an order reads on a card or a list row. */
export function purchaseOrderFace(row: Row): DatabaseFace {
  return {
    title: row.order_number,
    leading: orderTile(),
    subtitle: row.supplier_name,
    muted: purchaseOrderMuted(row),
  }
}

/** The name screen readers give a row ("Select PO-0012, Gulf Phones"). */
export function purchaseOrderRowLabel(row: Row) {
  return `${row.order_number}, ${row.supplier_name}`
}
