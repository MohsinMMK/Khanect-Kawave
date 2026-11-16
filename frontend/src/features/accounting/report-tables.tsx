import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  Folder01Icon,
  Note01Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseStatusCell,
} from "@/components/database/database-cells"
import type { DatabaseColumn } from "@/components/database/database-model"
import { formatBusinessDate } from "@/lib/shop-time"
import { staffLabel } from "@/lib/staff-labels"
import type { StockValuation } from "@/lib/types"

import { amountColumn } from "./report-amount-column"
import { ReportDatabaseTable } from "./report-database-table"

/*
 * The Accounting reports' tables on the shared database table (DESIGN.md
 * "Database views"): party balances, a general ledger account's entries and
 * the valued stock. They keep the fixed shape (`fixed-shape.ts`): rows stay
 * in the report's order and columns in theirs, and the column menu only
 * freezes, wraps and resizes. Report rows only show, so none opens.
 */

/** The row's first column: always shown, with the row's main text. */
function titleCell(text: string) {
  return (
    <span className="flex min-w-0 flex-1 items-center ps-2">
      <DatabaseReadCell>
        <bdi>{text}</bdi>
      </DatabaseReadCell>
    </span>
  )
}

function textColumn<R>(
  id: string,
  label: string,
  icon: DatabaseColumn<R>["icon"],
  text: (row: R) => string,
  width = 180
): DatabaseColumn<R> {
  return {
    id,
    label,
    icon,
    width,
    sortable: true,
    value: text,
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        <bdi>{text(row)}</bdi>
      </DatabaseReadCell>
    ),
  }
}

export type PartyBalanceRow = {
  id: string
  display_name: string
  entry_kind: string
  open_amount: string
}

const PARTY_COLUMNS: DatabaseColumn<PartyBalanceRow>[] = [
  {
    ...textColumn<PartyBalanceRow>(
      "name",
      "Customer or supplier",
      UserCircleIcon,
      (row) => row.display_name,
      240
    ),
    title: true,
    cell: (row) => titleCell(row.display_name),
  },
  textColumn("kind", "Entry", Folder01Icon, (row) => row.entry_kind),
  amountColumn("open", "Open", (row) => row.open_amount),
]

/** Open receivables or payables. */
export function PartyBalancesTable({
  rows,
  searched,
  report,
  resetKey,
}: {
  rows: readonly PartyBalanceRow[]
  searched: boolean
  report: "receivables" | "payables"
  resetKey: string
}) {
  return (
    <ReportDatabaseTable
      label={report === "receivables" ? "Receivables" : "Payables"}
      noun={["balance", "balances"]}
      storageKey={`kawave.accounting.${report}.table.v1`}
      columns={PARTY_COLUMNS}
      rows={rows}
      rowLabel={(row) => row.display_name}
      resetKey={resetKey}
      emptyIcon={UserCircleIcon}
      emptyTitle={
        searched ? "No matching customers or suppliers" : "Nothing open"
      }
      emptyDescription={
        searched
          ? "Try a different name."
          : `No open ${report === "receivables" ? "receivables" : "payables"}.`
      }
    />
  )
}

export type LedgerRow = {
  id: string
  /** The business date, not the UTC instant it was recorded. */
  transaction_date: string
  debit: string
  credit: string
  memo: string
}

const LEDGER_COLUMNS: DatabaseColumn<LedgerRow>[] = [
  {
    id: "at",
    label: "Date",
    icon: Calendar03Icon,
    width: 160,
    title: true,
    sortable: true,
    value: (row) => row.transaction_date,
    cell: (row) => titleCell(formatBusinessDate(row.transaction_date)),
  },
  amountColumn("debit", "Debit", (row: LedgerRow) => row.debit),
  amountColumn("credit", "Credit", (row: LedgerRow) => row.credit),
  textColumn("memo", "Memo", Note01Icon, (row) => row.memo, 280),
]

/** One account's general ledger entries. */
export function LedgerTable({
  rows,
  resetKey,
}: {
  rows: readonly LedgerRow[]
  resetKey: string
}) {
  return (
    <ReportDatabaseTable
      label="General ledger"
      noun={["entry", "entries"]}
      storageKey="kawave.accounting.ledger.table.v1"
      columns={LEDGER_COLUMNS}
      rows={rows}
      rowLabel={(row) => `${formatBusinessDate(row.transaction_date)} entry`}
      resetKey={resetKey}
      emptyIcon={Note01Icon}
      emptyTitle="No entries"
      emptyDescription="No entries match this account and date range."
    />
  )
}

type DeviceRow = StockValuation["devices"][number] & { id: string }

const DEVICE_COLUMNS: DatabaseColumn<DeviceRow>[] = [
  {
    id: "status",
    label: "Status",
    icon: CheckmarkCircle02Icon,
    width: 160,
    title: true,
    sortable: true,
    value: (row) => staffLabel(row.status),
    cell: (row) => (
      <span className="flex min-w-0 flex-1 items-center ps-2">
        <DatabaseStatusCell tone="muted">
          {staffLabel(row.status)}
        </DatabaseStatusCell>
      </span>
    ),
  },
  textColumn(
    "location",
    "Location",
    Folder01Icon,
    (row: DeviceRow) => row.location_code
  ),
  amountColumn("cost", "Current cost", (row: DeviceRow) => row.current_cost),
]

/** The valued devices in stock. */
export function ValuedDevicesTable({
  rows,
}: {
  rows: StockValuation["devices"]
}) {
  return (
    <ReportDatabaseTable
      label="Valued devices"
      noun={["device", "devices"]}
      storageKey="kawave.accounting.stock-devices.table.v1"
      columns={DEVICE_COLUMNS}
      rows={rows.map((row) => ({ ...row, id: row.device_id }))}
      rowLabel={(row) =>
        `${staffLabel(row.status)} device, ${row.location_code}`
      }
      emptyIcon={Folder01Icon}
      emptyTitle="No valued devices"
      emptyDescription="Only stock you have now is included."
    />
  )
}

type AccessoryRow = StockValuation["accessories"][number] & { id: string }

function accessoryQuantity(row: AccessoryRow) {
  const stock = `${row.quantity}${row.base_unit_symbol ? ` ${row.base_unit_symbol}` : ""}`
  return row.transaction_quantity_equivalent && row.active_pack_symbol
    ? `${row.transaction_quantity_equivalent} ${row.active_pack_symbol} → ${stock}`
    : stock
}

const ACCESSORY_COLUMNS: DatabaseColumn<AccessoryRow>[] = [
  {
    ...textColumn<AccessoryRow>(
      "sku",
      "Item code",
      Folder01Icon,
      (row) => row.sku
    ),
    title: true,
    cell: (row) => titleCell(row.sku),
  },
  textColumn(
    "location",
    "Location",
    Folder01Icon,
    (row: AccessoryRow) => row.location_code
  ),
  textColumn("qty", "Quantity", Folder01Icon, accessoryQuantity, 220),
  amountColumn("value", "Value", (row: AccessoryRow) => row.value),
]

/** The valued accessories in stock. */
export function ValuedAccessoriesTable({
  rows,
}: {
  rows: StockValuation["accessories"]
}) {
  return (
    <ReportDatabaseTable
      label="Valued accessories"
      noun={["accessory", "accessories"]}
      storageKey="kawave.accounting.stock-accessories.table.v1"
      columns={ACCESSORY_COLUMNS}
      rows={rows.map((row) => ({ ...row, id: row.variant_id }))}
      rowLabel={(row) => `${row.sku}, ${row.location_code}`}
      emptyIcon={Folder01Icon}
      emptyTitle="No valued accessories"
      emptyDescription="Accessories in stock are valued at their average cost."
    />
  )
}
