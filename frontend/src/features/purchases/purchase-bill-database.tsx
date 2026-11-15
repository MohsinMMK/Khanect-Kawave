import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  Calendar03Icon,
  DeliveryReturn01Icon,
  Money03Icon,
  Package01Icon,
  ShoppingBag01Icon,
  Tag01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
  OptionChip,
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
import { registerBusinessDay } from "@/features/invoices/invoice-register"
import {
  anyOfValues,
  columnServerRules,
  dayRangeOfRules,
  firstSort,
  intersectRanges,
} from "@/components/database/database-server-rules"
import type { CustomPropertyQuery } from "@/lib/custom-properties"
import { isCancelledDocument } from "@/lib/document-status"
import { numberCell, type ExportColumn } from "@/lib/export-table"
import { formatCount, formatMoney } from "@/lib/money"
import { staffLabel } from "@/lib/staff-labels"
import { statusTone } from "@/lib/status-tones"
import type { DocumentListRow } from "@/lib/types"

import {
  PURCHASE_DATE_RANGES,
  PURCHASE_TYPES,
  type PurchaseDateRange,
  type PurchasesSearch,
  billStatus,
  billTypeLabel,
  documentTotal,
  isPurchaseBill,
  partyName,
  purchaseDate,
} from "./purchase-bill-search"

/*
 * The Purchases register as a shared database (DESIGN.md "Database
 * views"): its columns, the Type and Date filters, the Status and Type
 * boards and the views it starts with. A saved purchase or return to
 * supplier is a posted document: its type is set when it is saved and its
 * status only changes by cancelling, so every cell only shows and both
 * boards are locked. The Type filter (or a Type rule that leaves one
 * scope) picks the server scope (both kinds of purchase, one kind, or
 * returns), the Date filter and Date rules the date range, and the Date
 * sort the order; the rows are tested again against every Type and Date
 * rule. Rules on other columns narrow the loaded rows only. A view keeps
 * them in this browser.
 */

type Row = DocumentListRow

export const PURCHASE_BILL_VIEWS_STORAGE_KEY = "kawave.purchases.views.v1"

/** The Returns view's id, for a `view=returns` link from a record. */
const PURCHASE_BILL_RETURNS_VIEW_ID = "returns"

// The card's subtitle already names the supplier or customer.
const CARD_HIDDEN = ["party", "status"]

export const DEFAULT_PURCHASE_BILL_VIEWS: readonly DatabaseView[] = [
  makeView({ id: "purchases", name: "Purchases", layout: "table" }),
  makeView({ id: "list", name: "List", layout: "list", hidden: CARD_HIDDEN }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "status",
    hidden: CARD_HIDDEN,
  }),
  makeView({
    id: PURCHASE_BILL_RETURNS_VIEW_ID,
    name: "Returns",
    layout: "table",
    filters: { type: ["purchase_return"] },
  }),
]

/* ------------------------------------------------------------------------ */
/* Server query                                                              */
/* ------------------------------------------------------------------------ */

/** What `/api/documents/page` lists: both kinds of purchase, one, or returns. */
type PurchaseBillScope =
  | "purchases"
  | (typeof PURCHASE_TYPES)[number]
  | "purchase_return"

/**
 * The filters `fetchDocumentPage` sends for a view, before `offset` and
 * `limit`: the same parameters the old register sent for the same URL
 * (`scope`, `search`, `date_from`, `date_to`, `oldest_first`).
 */
export type PurchaseBillQuery = {
  scope: PurchaseBillScope
  search: string
  date_from: string | undefined
  date_to: string | undefined
  oldest_first: boolean
} & CustomPropertyQuery

/**
 * The documents a view lists, from its Type filter, else from the types
 * its Type rules leave: returns alone, one kind of purchase, or both.
 * Rules mixing returns and purchases list purchases; the server lists one
 * or the other.
 */
function purchaseBillScopeOf(view: DatabaseView): PurchaseBillScope {
  const chosen =
    view.filters.type?.[0] ??
    singleScope(anyOfValues(columnServerRules(viewRules(view), "type")))
  if (chosen === "purchase_return") return "purchase_return"
  return PURCHASE_TYPES.find((type) => type === chosen) ?? "purchases"
}

/** The one type rules leave, or undefined for several or none. */
function singleScope(types: readonly string[] | null): string | undefined {
  return types?.length === 1 ? types[0] : undefined
}

/** True for a view of returns to supplier. */
export function purchaseBillIsReturns(view: DatabaseView) {
  return purchaseBillScopeOf(view) === "purchase_return"
}

/** The view's Date filter, if any. */
function purchaseBillDateOf(view: DatabaseView): PurchaseDateRange | undefined {
  const chosen = view.filters.date?.[0]
  return PURCHASE_DATE_RANGES.find((range) => range === chosen)
}

/**
 * Oldest first only when the view sorts Date ascending; the server sorts
 * by date alone, so any other sort keeps newest first.
 */
function purchaseBillOldestFirst(sort: DatabaseSort | null) {
  return sort?.column === "date" && sort.dir === "asc"
}

/**
 * The server query a view asks for. `settledSearch` is the debounced `q`
 * from the URL; `today` is the shop's business day (`shopToday()`), read
 * on each render so the date range ends on today.
 */
export function purchaseBillQueryOf(
  view: DatabaseView,
  settledSearch: string,
  today: string,
  /** The view's columns with the shop's own; none by default. */
  columns: readonly DatabaseColumn<Row>[] = []
): PurchaseBillQuery {
  const preset = purchaseBillDateOf(view) ?? "all"
  const firstDate = new Date(`${today}T12:00:00Z`)
  firstDate.setUTCDate(
    firstDate.getUTCDate() -
      (preset === "last-7" ? 6 : preset === "last-30" ? 29 : 0)
  )
  const range = intersectRanges(
    preset === "all"
      ? {}
      : { from: firstDate.toISOString().slice(0, 10), to: today },
    dayRangeOfRules(columnServerRules(viewRules(view), "date"), today)
  )
  return {
    scope: purchaseBillScopeOf(view),
    search: settledSearch.trim(),
    date_from: range.from,
    date_to: range.to,
    oldest_first: purchaseBillOldestFirst(firstSort(view)),
    ...customPropertyQueryOf(view, columns),
  }
}

/**
 * Whether a loaded row belongs to the view's scope. The server already
 * filters; this keeps rows of a page fetched under another view out while
 * the new one loads, and out of the download, as the old register did.
 */
export function purchaseBillRowMatches(view: DatabaseView) {
  const scope = purchaseBillScopeOf(view)
  return (row: Row) =>
    scope === "purchase_return"
      ? row.doc_type === "purchase_return"
      : isPurchaseBill(row.doc_type) &&
        (scope === "purchases" || row.doc_type === scope)
}

/** The download's file name: "Returns to supplier" or "Purchases". */
export function purchaseBillDownloadName(view: DatabaseView) {
  return purchaseBillIsReturns(view) ? "Returns to supplier" : "Purchases"
}

/**
 * The view an old `/purchases` link asks for: `view=returns` opens the
 * Returns view (the first view listing returns), anything else none.
 */
export function requestedPurchaseBillView(
  search: Pick<PurchasesSearch, "view">,
  views: readonly DatabaseView[]
): string | undefined {
  if (search.view !== "returns") return undefined
  return views.find(purchaseBillIsReturns)?.id
}

/* ------------------------------------------------------------------------ */
/* Filters and groups                                                        */
/* ------------------------------------------------------------------------ */

const TYPE_FILTER_OPTIONS: readonly DatabaseOption[] = [
  { value: "supplier_purchase", label: "From suppliers" },
  { value: "customer_purchase", label: "Bought from customers" },
  { value: "purchase_return", label: "Returns to supplier" },
]

const DATE_FILTER_OPTIONS: readonly DatabaseOption[] = [
  { value: "today", label: "Today" },
  { value: "last-7", label: "Last 7 days" },
  { value: "last-30", label: "Last 30 days" },
]

/** A type as its cell shows it: plain words, as the old register did. */
const TYPE_OPTIONS: readonly DatabaseOption[] = (
  ["supplier_purchase", "customer_purchase", "purchase_return"] as const
).map((type) => ({ value: type, label: billTypeLabel(type) }))

const STATUS_OPTIONS: readonly DatabaseOption[] = statusOptions(
  "bill",
  ["posted", "reversed"],
  staffLabel
)

const STATUS_LOCKED = "Status changes only by cancelling"
const TYPE_LOCKED = "Type is set when the purchase is saved"

/** A status as a chip, coloured as its status dot is. */
function statusOption(status: string): DatabaseOption {
  return (
    STATUS_OPTIONS.find((option) => option.value === status) ?? {
      value: status,
      label: staffLabel(status),
      tone: databaseTone(statusTone("bill", status)),
    }
  )
}

export function purchaseBillFilters(): DatabaseFilter[] {
  return [
    {
      id: "type",
      label: "Type",
      icon: Tag01Icon,
      anyLabel: "All purchases",
      options: TYPE_FILTER_OPTIONS,
    },
    {
      id: "date",
      label: "Date (shop time)",
      icon: Calendar03Icon,
      anyLabel: "All dates",
      options: DATE_FILTER_OPTIONS,
    },
  ]
}

/**
 * The Status and Type boards. Both are locked: a saved purchase never
 * changes type, and it is cancelled from its record, not by moving a card.
 */
export function purchaseBillGroups(): DatabaseGroup<Row>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: Activity01Icon,
      options: STATUS_OPTIONS,
      of: billStatus,
      locked: STATUS_LOCKED,
    },
    {
      id: "type",
      label: "Type",
      icon: Tag01Icon,
      options: TYPE_OPTIONS,
      of: (row) => row.doc_type,
      locked: TYPE_LOCKED,
    },
  ]
}

/* ------------------------------------------------------------------------ */
/* Columns and face                                                          */
/* ------------------------------------------------------------------------ */

function itemCount(row: Row) {
  return (
    row.item_count ??
    row.lines?.filter((line) => line.line_kind !== "account").length
  )
}

function billTile(row: Row) {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={
          row.doc_type === "purchase_return"
            ? DeliveryReturn01Icon
            : ShoppingBag01Icon
        }
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

/**
 * Every Purchases column; each only shows. `returns` names the number and
 * party columns for a view of returns, as the old Returns tab did.
 */
export function purchaseBillColumns(returns = false): DatabaseColumn<Row>[] {
  const noun = returns ? "Return" : "Purchase"
  return recordKindColumns("purchase", [
    {
      id: "number",
      type: "identifier",
      label: noun,
      icon: returns ? DeliveryReturn01Icon : ShoppingBag01Icon,
      width: 200,
      title: true,
      value: (row) => row.doc_number,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {billTile(row)}
          <DatabaseTextCell
            title
            value={row.doc_number}
            label={noun}
            wrapped={wrapped}
          />
        </span>
      ),
    },
    propertyColumn<Row>({
      type: "relation",
      id: "party",
      label: returns ? "Supplier" : "Supplier or customer",
      icon: UserIcon,
      width: 220,
      read: (row) =>
        recordLink(
          row.doc_type === "customer_purchase" ? "customer" : "supplier",
          row.party_id,
          partyName(row)
        ),
    }),
    {
      id: "type",
      type: "select",
      options: TYPE_OPTIONS,
      // The list endpoint takes one scope (`scope`).
      serverFilter: true,
      label: "Type",
      icon: Tag01Icon,
      width: 190,
      filter: "type",
      group: "type",
      hint: TYPE_LOCKED,
      value: (row) => row.doc_type,
      preview: (row) => billTypeLabel(row.doc_type),
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.doc_type}
          label="Type"
          options={
            TYPE_OPTIONS.some((option) => option.value === row.doc_type)
              ? TYPE_OPTIONS
              : [{ value: row.doc_type, label: billTypeLabel(row.doc_type) }]
          }
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "items",
      type: "number",
      label: "Items",
      icon: Package01Icon,
      width: 110,
      numeric: true,
      format: formatCount,
      value: (row) => itemCount(row) ?? null,
      preview: (row) => {
        const count = itemCount(row)
        return count == null ? null : formatCount(count)
      },
      cell: (row) => {
        const count = itemCount(row)
        return (
          <DatabaseReadCell numeric>
            {count == null ? null : formatCount(count)}
          </DatabaseReadCell>
        )
      },
    },
    {
      id: "date",
      type: "date",
      // The list endpoint takes a date range (`date_from`, `date_to`).
      serverFilter: true,
      label: "Date",
      icon: Calendar03Icon,
      width: 140,
      sortable: true,
      filter: "date",
      value: (row) => registerBusinessDay(row) ?? "",
      preview: (row) => purchaseDate(row),
      cell: (row) => <DatabaseReadCell>{purchaseDate(row)}</DatabaseReadCell>,
    },
    {
      id: "status",
      type: "status",
      options: STATUS_OPTIONS,
      label: "Status",
      icon: Activity01Icon,
      width: 140,
      group: "status",
      hint: STATUS_LOCKED,
      value: billStatus,
      preview: (row) => staffLabel(billStatus(row)),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <OptionChip option={statusOption(billStatus(row))} />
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
      // A cancelled (reversed) purchase or return moved no money: it stays
      // out of Sum and Average. A view lists purchases or returns, never both.
      inCalc: (row) => !isCancelledDocument(row),
      format: (value) => formatMoney(String(value)),
      value: (row) => Number(documentTotal(row)),
      preview: (row) => <MoneyText value={documentTotal(row)} />,
      cell: (row) => (
        <DatabaseReadCell numeric>
          <MoneyText value={documentTotal(row)} />
        </DatabaseReadCell>
      ),
    },
  ])
}

/** A cancelled purchase or return reads quieter. */
export function purchaseBillMuted(row: Row) {
  return isCancelledDocument(row)
}

/** How a purchase or return reads on a card or a list row. */
export function purchaseBillFace(row: Row): DatabaseFace {
  return {
    title: row.doc_number,
    leading: billTile(row),
    subtitle: partyName(row),
    muted: purchaseBillMuted(row),
  }
}

/** The name screen readers give a row ("Select PU-000012, Gulf Phones"). */
export function purchaseBillRowLabel(row: Row) {
  return `${row.doc_number}, ${partyName(row)}`
}

/* ------------------------------------------------------------------------ */
/* Download                                                                  */
/* ------------------------------------------------------------------------ */

/** IMEI and serial numbers recorded when the purchase or return was saved. */
function historicalIdentifiers(row: Row) {
  if (!row.lines) return row.search_text ? [row.search_text] : []
  return row.lines.flatMap((line) => {
    const identity = line.identity
    if (!identity?.recorded_at_posting) return []
    return [...identity.imeis, identity.serial].filter(
      (value): value is string => Boolean(value)
    )
  })
}

/**
 * The purchases download: one row per saved purchase or return, with when
 * it was typed in ("Saved at", from `formatSavedAt`) and the IMEI or serial
 * numbers recorded at posting. CSV, Excel and PDF share it. Date is the
 * purchase's own business date.
 */
export function purchaseBillExportColumns(
  formatSavedAt: (value: string | null) => string
): ExportColumn<Row>[] {
  return [
    { header: "Purchase number", value: (row) => row.doc_number },
    { header: "Type", value: (row) => billTypeLabel(row.doc_type) },
    { header: "Supplier or seller", value: (row) => partyName(row) },
    { header: "Date", value: (row) => purchaseDate(row) },
    { header: "Saved at", value: (row) => formatSavedAt(row.posted_at) },
    { header: "Status", value: (row) => staffLabel(billStatus(row)) },
    { header: "Items", value: (row) => itemCount(row) ?? 0 },
    { header: "Total", value: (row) => numberCell(documentTotal(row)) },
    {
      header: "IMEI or serial numbers",
      value: (row) => historicalIdentifiers(row).join(" | "),
    },
  ]
}
