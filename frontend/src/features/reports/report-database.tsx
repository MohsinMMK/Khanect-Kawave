import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Calendar03Icon,
  Cash01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Coins01Icon,
  DeliveryReturn01Icon,
  Invoice01Icon,
  Location01Icon,
  Money03Icon,
  Note01Icon,
  Package01Icon,
  PercentIcon,
  SmartPhone01Icon,
  Store01Icon,
  Tag01Icon,
  Timer01Icon,
  UserAccountIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"

import {
  DatabaseReadCell,
  DatabaseStatusChip,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseColumnType,
  type DatabaseFilter,
  type DatabaseOption,
  type DatabaseValue,
  type DatabaseView,
} from "@/components/database/database-model"
import { databaseTone } from "@/components/database/database-status"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { buttonVariants } from "@/components/ui/button"
import { numberCell, type ExportColumn } from "@/lib/export-table"
import { locationLabel } from "@/lib/location-label"
import { displayQuantity, formatMoney } from "@/lib/money"
import { formatBusinessDate, formatShop } from "@/lib/shop-time"
import type { StatusTone } from "@/lib/status-tones"
import type { OperationalReportKind, OperationalReportRow } from "@/lib/types"

import { REPORT_VIEWS, reportView } from "./report-model"

/*
 * The Reports as shared databases (DESIGN.md "Database views"): each report
 * kind describes its columns, its Location and Balance filters and the views
 * it starts with. A report is a read-only table of posted facts, so every
 * cell only shows. The date range, Location and Balance go to the server;
 * the search, the typed rules and the sort (the shared engine's, by each
 * column's type) work on the rows loaded so far.
 */

type Row = OperationalReportRow
type ReportColumn = DatabaseColumn<Row>

const UNAVAILABLE = "Unavailable"

function text(value: unknown, fallback = UNAVAILABLE) {
  return typeof value === "string" && value ? value : fallback
}

function reportLocation(row: Row) {
  if (!row.location_name && !row.location_code) return UNAVAILABLE
  return locationLabel({
    id: row.location_id,
    code: row.location_code,
    name: row.location_name,
  })
}

function quantityText(row: Row) {
  const recorded =
    typeof row.quantity === "string" ? displayQuantity(row.quantity) : undefined
  const stock = `${text(recorded)}${row.base_unit_symbol ? ` ${row.base_unit_symbol}` : ""}`
  return row.transaction_quantity && row.pack_symbol
    ? `${displayQuantity(row.transaction_quantity)} ${row.pack_symbol} → ${stock}`
    : stock
}

function categoryText(row: Row) {
  return text(
    row.category_name,
    row.category_snapshot_source === "legacy_unknown"
      ? "Historical category unavailable"
      : "Uncategorized"
  )
}

/**
 * Date columns as the shop reads them: a due date is a business day, a
 * time is shown in the shop's time zone. Their raw value still sorts and
 * filters as a date; the cell, the search and the downloads use these
 * words.
 */
const DATE_TEXT: Record<string, (row: Row) => string> = {
  due: (row) => formatBusinessDate(row.due_on, UNAVAILABLE),
  occurred: (row) => formatShop(row.occurred_at, UNAVAILABLE),
}

/** The words that name a row, by report: its title column. */
const TITLE: Record<OperationalReportKind, (row: Row) => string> = {
  sales: (row) => text(row.item_name),
  purchases: (row) => text(row.item_name),
  returns: (row) => text(row.item_name),
  dues: (row) => text(row.party_name),
  shifts: (row) => text(row.opened_by),
  audit: (row) => text(row.action),
  stock_age: (row) => `${text(row.product_name)} · ${text(row.variant_name)}`,
  sales_by_item: (row) => text(row.label),
  sales_by_section: (row) => text(row.label),
  sales_by_hour: (row) => text(row.label),
  sales_by_cashier: (row) => text(row.label),
  sales_by_channel: (row) => text(row.label),
}

/** "1 sale", "12 sales": how many sales a summary group comes from. */
function salesCountText(row: Row) {
  const count = row.sales_count
  if (typeof count !== "number") return ""
  return count === 1 ? "1 sale" : `${count} sales`
}

/** A short line under the title on a list row, by report. */
const SUBTITLE: Record<OperationalReportKind, (row: Row) => string> = {
  sales: (row) => reportLocation(row),
  purchases: (row) => text(row.supplier_name, ""),
  returns: (row) => text(row.doc_type, ""),
  dues: (row) =>
    row.due_on ? `Due ${formatBusinessDate(row.due_on, row.due_on)}` : "",
  shifts: (row) => formatShop(row.opened_at, ""),
  audit: (row) => text(row.actor, ""),
  stock_age: (row) => reportLocation(row),
  sales_by_item: salesCountText,
  sales_by_section: salesCountText,
  sales_by_hour: salesCountText,
  sales_by_cashier: salesCountText,
  sales_by_channel: salesCountText,
}

function reportTile(kind: OperationalReportKind) {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={reportView(kind).icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

function titleColumn(
  kind: OperationalReportKind,
  label: string,
  width = 240
): ReportColumn {
  const title = TITLE[kind]
  return {
    id: "title",
    label,
    icon: reportView(kind).icon,
    width,
    title: true,
    type: "text",
    sortable: true,
    value: title,
    cell: (row, wrapped) => (
      <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
        {reportTile(kind)}
        <DatabaseTextCell
          title
          readOnly
          value={title(row)}
          label={label}
          wrapped={wrapped}
        />
      </span>
    ),
  }
}

function textColumn(
  id: string,
  label: string,
  icon: IconSvgElement,
  value: (row: Row) => string | null,
  options: {
    width?: number
    filter?: string
    /** How the column sorts and filters; plain text by default. */
    type?: DatabaseColumnType
    /** The words shown when they differ from the sorted value (dates). */
    shown?: (row: Row) => string
    /** A finer order than the type's own (a time within one day). */
    compare?: (a: Row, b: Row) => number
  } = {}
): ReportColumn {
  const shown = options.shown ?? ((row: Row) => value(row) ?? UNAVAILABLE)
  return {
    id,
    label,
    icon,
    width: options.width ?? 170,
    type: options.type ?? "text",
    ...(options.compare ? { compare: options.compare } : {}),
    sortable: true,
    // A column with the server's filter narrows only by that filter: a
    // typed rule would match only the loaded page.
    ...(options.filter ? { filter: options.filter, noRules: true } : {}),
    value,
    ...(options.shown ? { preview: (row: Row) => shown(row) } : {}),
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        <bdi>{shown(row)}</bdi>
      </DatabaseReadCell>
    ),
  }
}

/**
 * A money column. The value is the server's exact amount, never a float,
 * so sorting, the CSV and the figures on screen keep every digit. Its
 * footer figures are worked exactly (`money`) and, while more rows can
 * load, say they cover the loaded rows only. Operational report columns
 * are not `locked`: their List view hides some of them.
 */
function moneyColumn(
  id: string,
  label: string,
  field: keyof Row,
  icon: IconSvgElement = Money03Icon,
  /** A figure per row that means nothing added up, like a shift's cash. */
  { noSum = false }: { noSum?: boolean } = {}
): ReportColumn {
  const amount = (row: Row) => {
    const value = row[field]
    return typeof value === "string" ? value : ""
  }
  const shown = (row: Row) =>
    amount(row) ? <MoneyText value={amount(row)} /> : UNAVAILABLE
  return {
    id,
    label,
    icon,
    width: 160,
    type: "money",
    numeric: true,
    money: true,
    sortable: true,
    noSum,
    value: amount,
    preview: shown,
    cell: (row) => <DatabaseReadCell numeric>{shown(row)}</DatabaseReadCell>,
  }
}

/**
 * The recorded quantity: it sorts and filters by the stock figure, and
 * reads with its units ("2 box → 24 pcs").
 */
function quantityColumn(): ReportColumn {
  return {
    id: "quantity",
    label: "Quantity",
    icon: Package01Icon,
    width: 170,
    type: "quantity",
    numeric: true,
    sortable: true,
    value: (row) => (typeof row.quantity === "string" ? row.quantity : null),
    preview: quantityText,
    cell: (row) => (
      <DatabaseReadCell numeric>{quantityText(row)}</DatabaseReadCell>
    ),
  }
}

/** Every status a report sends, by field: the word the chip shows. */
const STATUS_WORDS: Record<"due_status" | "status", readonly string[]> = {
  due_status: ["overdue", "due_today", "upcoming", "unavailable"],
  status: ["open", "closed"],
}

/**
 * A status as registers show it: a chip with the recorded word. Overdue
 * money and an open till ask for attention; everything else is quiet.
 */
function statusColumn(
  field: "due_status" | "status",
  attention: string
): ReportColumn {
  const word = (row: Row) => text(row[field])
  const options: DatabaseOption[] = STATUS_WORDS[field].map((value) => ({
    value,
    label: value,
    tone: databaseTone(value === attention ? "warning" : "muted"),
  }))
  return {
    id: "status",
    label: "Status",
    icon: CheckmarkCircle02Icon,
    width: 150,
    type: "status",
    options,
    sortable: true,
    value: (row) => row[field] || null,
    preview: (row) => word(row),
    cell: (row, wrapped) => {
      const tone: StatusTone = word(row) === attention ? "warning" : "muted"
      return (
        <DatabaseReadCell wrapped={wrapped}>
          <DatabaseStatusChip tone={tone}>{word(row)}</DatabaseStatusChip>
        </DatabaseReadCell>
      )
    },
  }
}

/** The document a row posted from; its number is the link. */
function documentColumn(): ReportColumn {
  return {
    id: "document",
    label: "Document",
    icon: Invoice01Icon,
    width: 170,
    type: "identifier",
    sortable: true,
    value: (row) => row.doc_number ?? "",
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        {/* A sale line's own id is not a document's, so a row without its
            document shows the number and no link. */}
        {row.document_id ? (
          <Link
            to="/documents/$documentId"
            params={{ documentId: row.document_id }}
            className={buttonVariants({ variant: "link", size: "text-link" })}
          >
            {row.doc_number || "View document"}
          </Link>
        ) : (
          row.doc_number
        )}
      </DatabaseReadCell>
    ),
  }
}

/** A device row's link to the device's sheet over the register (Stock age). */
function detailsColumn(): ReportColumn {
  return {
    id: "details",
    label: "Details",
    icon: SmartPhone01Icon,
    width: 150,
    type: "text",
    // Only a link: nothing to filter by.
    noRules: true,
    value: () => "",
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        {row.device_id ? (
          <Link
            to="/devices"
            search={{ device: row.device_id }}
            className={buttonVariants({ variant: "link", size: "text-link" })}
          >
            View device
          </Link>
        ) : null}
      </DatabaseReadCell>
    ),
  }
}

/** How many sales a summary group comes from. */
function salesCountColumn(): ReportColumn {
  return {
    id: "sales_count",
    label: "Sales",
    icon: Invoice01Icon,
    width: 120,
    type: "number",
    numeric: true,
    sortable: true,
    value: (row) => row.sales_count ?? null,
    cell: (row) => (
      <DatabaseReadCell numeric>
        {typeof row.sales_count === "number"
          ? String(row.sales_count)
          : UNAVAILABLE}
      </DatabaseReadCell>
    ),
  }
}

/**
 * A sales summary's columns: one row per item, section, hour, staff member
 * or channel, its sales added up on the server over every sale in the
 * period. Channels add the commission the app keeps and what is left.
 */
function summaryColumns(
  kind: OperationalReportKind,
  label: string,
  books: boolean,
  { withQuantity = false, withCommission = false } = {}
): ReportColumn[] {
  return [
    titleColumn(kind, label),
    ...(withQuantity ? [quantityColumn()] : []),
    salesCountColumn(),
    moneyColumn("gross", "Before discounts", "gross_sales"),
    moneyColumn("net", "Net sales", "net_sales"),
    ...(withCommission
      ? [
          moneyColumn("commission", "Commission", "commission", PercentIcon),
          moneyColumn(
            "after_commission",
            "After commission",
            "after_commission",
            Wallet01Icon
          ),
        ]
      : []),
    ...(books
      ? [
          moneyColumn("cost", "Cost", "cost", Coins01Icon),
          moneyColumn("margin", "Margin", "margin", PercentIcon),
        ]
      : []),
  ]
}

/** The plain word for a return's document type, never the raw code (RET-2). */
export function returnKindLabel(docType: string | null | undefined) {
  if (docType === "sale_return") return "Customer return"
  if (docType === "purchase_return") return "Supplier return"
  return text(docType)
}

/** The Location column offers the Location filter from its header menu. */
function locationColumn(): ReportColumn {
  return textColumn("location", "Location", Location01Icon, reportLocation, {
    filter: "location",
    type: "select",
  })
}

/**
 * Every column of one report in its default order, for this viewer. The
 * financial columns (margin, current cost) exist only for books roles, so
 * they are not in the view menus, the search or the exports of anyone else.
 */
export function reportColumns(
  kind: OperationalReportKind,
  books: boolean
): ReportColumn[] {
  switch (kind) {
    case "sales":
      return [
        titleColumn(kind, "Item"),
        documentColumn(),
        textColumn("category", "Category", Tag01Icon, categoryText, {
          type: "select",
        }),
        locationColumn(),
        quantityColumn(),
        moneyColumn("net", "Net sales", "net_sales"),
        ...(books
          ? [moneyColumn("margin", "Margin", "margin", PercentIcon)]
          : []),
      ]
    case "purchases":
      return [
        titleColumn(kind, "Item"),
        documentColumn(),
        textColumn("supplier", "Supplier", Store01Icon, (row) =>
          text(row.supplier_name)
        ),
        locationColumn(),
        quantityColumn(),
        moneyColumn("value", "Purchase value", "purchase_value"),
      ]
    case "returns":
      return [
        titleColumn(kind, "Item"),
        documentColumn(),
        textColumn(
          "kind",
          "Return",
          DeliveryReturn01Icon,
          (row) => returnKindLabel(row.doc_type),
          { type: "select" }
        ),
        locationColumn(),
        quantityColumn(),
        moneyColumn("net", "Net return", "net_return"),
      ]
    case "dues":
      return [
        titleColumn(kind, "Customer or supplier"),
        documentColumn(),
        statusColumn("due_status", "overdue"),
        textColumn("due", "Due", Calendar03Icon, (row) => row.due_on ?? null, {
          width: 150,
          type: "date",
          shown: DATE_TEXT.due,
        }),
        moneyColumn("open", "Still owed", "open_amount", Wallet01Icon),
      ]
    case "shifts":
      return [
        titleColumn(kind, "Staff member"),
        statusColumn("status", "open"),
        moneyColumn("opening", "Start cash", "opening_cash", Cash01Icon, {
          noSum: true,
        }),
        moneyColumn("expected", "Should be", "expected_cash", Cash01Icon, {
          noSum: true,
        }),
        moneyColumn("variance", "Difference", "variance", Coins01Icon),
      ]
    case "audit":
      return [
        titleColumn(kind, "What changed"),
        textColumn("actor", "Who", UserAccountIcon, (row) => text(row.actor)),
        textColumn(
          "entity",
          "Record",
          Note01Icon,
          (row) => `${text(row.entity_type)} · ${text(row.entity_id)}`,
          { width: 240 }
        ),
        textColumn(
          "occurred",
          "When",
          Clock01Icon,
          (row) => row.occurred_at ?? null,
          {
            width: 200,
            type: "date",
            shown: DATE_TEXT.occurred,
            // A date sorts by day; the time keeps one day's changes in order.
            compare: (a, b) =>
              (a.occurred_at ?? "").localeCompare(b.occurred_at ?? ""),
          }
        ),
      ]
    case "stock_age":
      return [
        titleColumn(kind, "Device"),
        detailsColumn(),
        locationColumn(),
        {
          id: "age",
          label: "Age",
          icon: Timer01Icon,
          width: 130,
          type: "number",
          numeric: true,
          sortable: true,
          format: (value) => `${value} days`,
          value: (row) => row.age_days ?? null,
          cell: (row) => (
            <DatabaseReadCell numeric>
              {row.age_days === null || row.age_days === undefined
                ? UNAVAILABLE
                : `${row.age_days} days`}
            </DatabaseReadCell>
          ),
        },
        {
          id: "expiry",
          label: "Expiry",
          icon: Calendar03Icon,
          width: 240,
          type: "text",
          // The same words on every row: nothing to filter by.
          noRules: true,
          value: () => "Unavailable — no expiry saved",
          cell: (_row, wrapped) => (
            <DatabaseReadCell wrapped={wrapped}>
              Unavailable — no expiry saved
            </DatabaseReadCell>
          ),
        },
        ...(books ? [moneyColumn("cost", "Current cost", "current_cost")] : []),
      ]
    case "sales_by_item":
      return summaryColumns(kind, "Item", books, { withQuantity: true })
    case "sales_by_section":
      return summaryColumns(kind, "Section", books)
    case "sales_by_hour":
      return summaryColumns(kind, "Hour", books)
    case "sales_by_cashier":
      return summaryColumns(kind, "Staff member", books)
    case "sales_by_channel":
      return summaryColumns(kind, "Channel", books, { withCommission: true })
  }
}

/** What a list row hides: each report's List view keeps two figures. */
const LIST_HIDDEN: Record<OperationalReportKind, string[]> = {
  sales: ["document", "category", "location", "margin"],
  purchases: ["document", "supplier", "location"],
  returns: ["document", "kind", "location"],
  dues: ["document", "due"],
  shifts: ["opening", "expected"],
  audit: ["entity"],
  stock_age: ["details", "location", "expiry"],
  sales_by_item: ["sales_count", "gross", "cost", "margin"],
  sales_by_section: ["sales_count", "gross", "cost", "margin"],
  sales_by_hour: ["sales_count", "gross", "cost", "margin"],
  sales_by_cashier: ["sales_count", "gross", "cost", "margin"],
  sales_by_channel: ["sales_count", "gross", "net", "cost", "margin"],
}

function defaultViews(kind: OperationalReportKind): readonly DatabaseView[] {
  return [
    makeView({ id: "table", name: reportView(kind).label, layout: "table" }),
    makeView({
      id: "list",
      name: "List",
      layout: "list",
      hidden: LIST_HIDDEN[kind],
    }),
  ]
}

/** The views each report starts with: its table, and a short List. */
export const DEFAULT_REPORT_VIEWS = Object.fromEntries(
  REPORT_VIEWS.map((view) => [view.value, defaultViews(view.value)])
) as Record<OperationalReportKind, readonly DatabaseView[]>

const BALANCE_OPTIONS: readonly DatabaseOption[] = [
  { value: "payable", label: "You owe suppliers" },
]

/**
 * The filters one report offers: the Location the server filters by and,
 * on Money owed for books roles, the side of the balance. Customers owe
 * you is the server's default, so it is the filter's "any".
 */
export function reportFilters(
  kind: OperationalReportKind,
  books: boolean,
  locations: readonly DatabaseOption[]
): DatabaseFilter[] {
  return [
    {
      id: "location",
      label: "Location",
      icon: Location01Icon,
      anyLabel: "All locations",
      options: locations,
    },
    ...(kind === "dues" && books
      ? [
          {
            id: "balance",
            label: "Balance",
            icon: Wallet01Icon,
            anyLabel: "Customers owe you",
            options: BALANCE_OPTIONS,
          },
        ]
      : []),
  ]
}

/** The part of the server query that comes from the open view. */
export type ReportViewScope = { location_id?: string; entry_kind?: string }

/** The Location and balance side the open view asks the server for. */
export function reportScopeOf(
  view: DatabaseView,
  kind: OperationalReportKind,
  books: boolean
): ReportViewScope {
  const location = view.filters.location?.[0]
  const duesSide = kind === "dues" && books
  return {
    ...(location ? { location_id: location } : {}),
    // Only the books see suppliers' side; others get the server's default.
    ...(duesSide
      ? {
          entry_kind:
            view.filters.balance?.[0] === "payable" ? "payable" : "receivable",
        }
      : {}),
  }
}

/** How a row reads on a list row. */
export function reportFace(
  kind: OperationalReportKind
): (row: Row) => DatabaseFace {
  return (row) => ({
    title: TITLE[kind](row),
    leading: reportTile(kind),
    subtitle: SUBTITLE[kind](row) || undefined,
  })
}

/** The name screen readers give a row ("Select Report item, Main shop"). */
export function reportRowLabel(
  kind: OperationalReportKind
): (row: Row) => string {
  return (row) => {
    const subtitle = SUBTITLE[kind](row)
    return subtitle ? `${TITLE[kind](row)}, ${subtitle}` : TITLE[kind](row)
  }
}

function valueText(value: DatabaseValue) {
  if (value === null) return ""
  return Array.isArray(value) ? value.join(" ") : String(value)
}

/**
 * The words the search finds a row by: every column's value, the dates and
 * the quantity as the cell reads them, and the document number. Reports
 * have no server search, so the engine's search narrows the rows loaded so
 * far with these words.
 */
export function reportSearchText(
  columns: readonly ReportColumn[]
): (row: Row) => string {
  return (row) =>
    [
      ...columns.map((column) => {
        const raw = valueText(column.value(row))
        const date = DATE_TEXT[column.id]
        if (date) return `${raw} ${date(row)}`
        return column.id === "quantity" ? quantityText(row) : raw
      }),
      row.doc_number ?? "",
    ].join(" ")
}

/** Columns that only open a link; a download leaves them out. */
const LINK_ONLY_COLUMNS = new Set(["details"])

/**
 * The columns a download writes: the view's, by their shown names. A money
 * column writes its exact amount as a number (or "Unavailable" when the
 * server sent none) and prints as money.
 */
export function reportExportColumns(
  columns: readonly ReportColumn[]
): ExportColumn<Row>[] {
  return columns
    .filter((column) => !LINK_ONLY_COLUMNS.has(column.id))
    .map((column): ExportColumn<Row> => {
      if (column.money) {
        return {
          header: column.label,
          value: (row) => {
            const amount = valueText(column.value(row))
            return amount ? numberCell(amount) : UNAVAILABLE
          },
          text: (row) => {
            const amount = valueText(column.value(row))
            return amount ? formatMoney(amount) : UNAVAILABLE
          },
        }
      }
      const date = DATE_TEXT[column.id]
      if (date) return { header: column.label, value: date }
      // The quantity downloads with its units, as the cell reads it.
      if (column.id === "quantity")
        return { header: column.label, value: quantityText }
      return {
        header: column.label,
        value: (row) => valueText(column.value(row)),
      }
    })
}
