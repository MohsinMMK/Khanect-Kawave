import { MoneyText } from "@/components/money-text"
import { numberCell } from "@/lib/export-table"
import type { RecordsTableColumn } from "@/components/records-table"
import { StatusDot } from "@/components/register-cells"
import type { StatusTone } from "@/lib/status-tones"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import { locationLabel } from "@/lib/location-label"
import type { OperationalReportRow } from "@/lib/types"

type ReportColumn = RecordsTableColumn<OperationalReportRow>
type ReportCell = Omit<ReportColumn, "id" | "header">

function text(value: unknown, fallback = "Unavailable") {
  return typeof value === "string" && value ? value : fallback
}

function money(value: unknown) {
  return typeof value === "string" ? <MoneyText value={value} /> : "Unavailable"
}

function reportLocation(row: OperationalReportRow) {
  if (!row.location_name && !row.location_code) return "Unavailable"
  return locationLabel({
    id: row.location_id,
    code: row.location_code,
    name: row.location_name,
  })
}

/**
 * A report status as registers show it: a dot and the recorded word. Overdue
 * money and an open till ask for attention; everything else is quiet.
 */
function status(value: unknown, attention: string) {
  const label = text(value)
  const tone: StatusTone = label === attention ? "warning" : "muted"
  return <StatusDot tone={tone}>{label}</StatusDot>
}

function quantity(row: OperationalReportRow) {
  const recorded =
    typeof row.quantity === "string" ? displayQuantity(row.quantity) : undefined
  const stock = `${text(recorded)}${row.base_unit_symbol ? ` ${row.base_unit_symbol}` : ""}`
  return row.transaction_quantity && row.pack_symbol
    ? `${displayQuantity(row.transaction_quantity)} ${row.pack_symbol} → ${stock}`
    : stock
}

const identity = (cell: ReportCell["cell"]): ReportCell => ({
  width: "identity",
  cell,
})
const location: ReportCell = {
  hideOnMobile: true,
  cell: reportLocation,
}
const quantityCell: ReportCell = {
  numeric: true,
  hideOnMobile: true,
  cell: quantity,
}
const moneyCell = (
  field: keyof OperationalReportRow,
  hideOnMobile = false
): ReportCell => ({
  width: "money",
  hideOnMobile,
  cell: (row) => money(row[field]),
  exportValue: (row) => {
    const value = row[field]
    return typeof value === "string" ? numberCell(value) : "Unavailable"
  },
})

/** How each report column draws its cell, by the ids in `report-model`. */
const REPORT_CELLS: Record<string, ReportCell> = {
  "sales.item": identity((row) => text(row.item_name)),
  "sales.category": {
    hideOnMobile: true,
    cell: (row) =>
      text(
        row.category_name,
        row.category_snapshot_source === "legacy_unknown"
          ? "Historical category unavailable"
          : "Uncategorized"
      ),
  },
  "sales.location": location,
  "sales.quantity": quantityCell,
  "sales.net": moneyCell("net_sales"),
  "sales.margin": moneyCell("margin", true),

  "purchases.item": identity((row) => text(row.item_name)),
  "purchases.supplier": {
    hideOnMobile: true,
    cell: (row) => text(row.supplier_name),
  },
  "purchases.location": location,
  "purchases.quantity": quantityCell,
  "purchases.value": moneyCell("purchase_value"),

  "returns.item": identity((row) => text(row.item_name)),
  "returns.kind": { hideOnMobile: true, cell: (row) => text(row.doc_type) },
  "returns.location": location,
  "returns.quantity": quantityCell,
  "returns.net": moneyCell("net_return"),

  "dues.party": identity((row) => text(row.party_name)),
  "dues.status": {
    kind: "status",
    hideOnMobile: true,
    cell: (row) => status(row.due_status, "overdue"),
  },
  "dues.due": { hideOnMobile: true, cell: (row) => text(row.due_on) },
  "dues.open": moneyCell("open_amount"),

  "shifts.staff": identity((row) => text(row.opened_by)),
  "shifts.status": {
    kind: "status",
    cell: (row) => status(row.status, "open"),
  },
  "shifts.opening": moneyCell("opening_cash", true),
  "shifts.expected": moneyCell("expected_cash", true),
  "shifts.variance": moneyCell("variance", true),

  "audit.action": identity((row) => text(row.action)),
  "audit.actor": { cell: (row) => text(row.actor) },
  "audit.entity": {
    hideOnMobile: true,
    cell: (row) => `${text(row.entity_type)} · ${text(row.entity_id)}`,
  },
  "audit.occurred": {
    hideOnMobile: true,
    cell: (row) => text(row.occurred_at),
  },

  "stock_age.item": identity(
    (row) => `${text(row.product_name)} · ${text(row.variant_name)}`
  ),
  "stock_age.location": location,
  "stock_age.age": {
    numeric: true,
    cell: (row) =>
      row.age_days === null || row.age_days === undefined
        ? "Unavailable"
        : `${row.age_days} days`,
  },
  "stock_age.expiry": {
    hideOnMobile: true,
    cell: () => "Unavailable — no expiry saved",
  },
  "stock_age.cost": moneyCell("current_cost", true),
}

/**
 * The table columns for the given column ids, in that order. Every column
 * but the first of its report may be hidden from its heading menu.
 */
export function reportTableColumns(
  shown: readonly { id: string; label: string }[],
  firstId: string
): ReportColumn[] {
  return shown.map((spec) => ({
    id: spec.id,
    header: spec.label,
    hideable: spec.id !== firstId,
    ...REPORT_CELLS[spec.id],
  }))
}
