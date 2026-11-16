import { numberCell, type ExportCell } from "@/lib/export-table"
import { formatMoney } from "@/lib/money"
import { formatBusinessDate } from "@/lib/shop-time"
import { staffLabel } from "@/lib/staff-labels"
import {
  isBalanceSheet,
  isLedgerLines,
  isPartyBalances,
  isProfitAndLoss,
  isStockValuation,
  isTrialBalance,
  type ReportKind,
} from "./accounting-model"
import type { AccountBalance } from "@/lib/types"

/**
 * An amount as the server sent it. Excel gets it as a number and the PDF
 * prints it formatted from this exact text, never through a float.
 */
type ReportAmount = Readonly<{ amount: string }>

/** A report cell: plain text or an amount. */
export type ReportCell = string | ReportAmount

/** One accounting report as a flat sheet: headings and rows of cells. */
type ReportSheet = {
  headers: string[]
  rows: ReportCell[][]
}

/** Row fields are not checked one by one, so a missing amount stays blank. */
function amountCell(value: string | null | undefined): ReportCell {
  return typeof value === "string" && value.trim() !== ""
    ? { amount: value.trim() }
    : ""
}

/** What Excel and a built CSV store: an amount as a number where it is safe. */
export function reportCellValue(cell: ReportCell | undefined): ExportCell {
  if (cell === undefined) return ""
  return typeof cell === "string" ? cell : numberCell(cell.amount)
}

/** What the printed PDF shows: an amount in the shop currency. */
export function reportCellText(cell: ReportCell | undefined): string {
  if (cell === undefined) return ""
  return typeof cell === "string" ? cell : formatMoney(cell.amount)
}

const STATEMENT_HEADERS = [
  "Section",
  "Code",
  "Account",
  "Debit",
  "Credit",
  "Balance",
]

function accountRows(section: string, accounts: AccountBalance[]) {
  return accounts.map<ReportCell[]>((account) => [
    section,
    account.code,
    account.name,
    amountCell(account.debit),
    amountCell(account.credit),
    amountCell(account.balance),
  ])
}

/** A statement line without an account: a total, shown in Balance. */
function totalRow(label: string, balance: string): ReportCell[] {
  return [label, "", "", "", "", amountCell(balance)]
}

/**
 * The rows an accounting report shows, for a download in Excel or PDF (and
 * CSV where the server has none). Returns null while the data is missing or
 * not the report's shape. `partySearch` narrows the receivables and
 * payables the same way the table does.
 */
export function accountingReportSheet(
  report: ReportKind,
  data: unknown,
  partySearch = ""
): ReportSheet | null {
  if (report === "trial_balance") {
    if (!isTrialBalance(data)) return null
    return {
      headers: STATEMENT_HEADERS,
      rows: [
        ...accountRows("Account balances", data.accounts),
        [
          "Total",
          "",
          "",
          amountCell(data.total_debit),
          amountCell(data.total_credit),
          "",
        ],
      ],
    }
  }
  if (report === "profit_loss") {
    if (!isProfitAndLoss(data)) return null
    return {
      headers: STATEMENT_HEADERS,
      rows: [
        ...accountRows("Income", data.income),
        ...accountRows("Cost of sales", data.cogs),
        totalRow("Gross profit", data.gross_profit),
        ...accountRows("Expenses", data.expenses),
        totalRow("Net result", data.net_result),
      ],
    }
  }
  if (report === "balance_sheet") {
    if (!isBalanceSheet(data)) return null
    return {
      headers: STATEMENT_HEADERS,
      rows: [
        ...accountRows("Assets", data.assets),
        totalRow("Total assets", data.total_assets),
        ...accountRows("Liabilities", data.liabilities),
        ...accountRows("Equity", data.equity),
        totalRow("Unclosed current result", data.current_result),
        totalRow(
          "Total liabilities and equity",
          data.total_liabilities_and_equity
        ),
      ],
    }
  }
  if (report === "stock") {
    if (!isStockValuation(data)) return null
    return {
      headers: ["Section", "Item", "Location", "Detail", "Value"],
      rows: [
        ...data.locations.map<ReportCell[]>((location) => [
          "Stock by location",
          location.name,
          location.code,
          `${location.device_count} devices · ${location.accessory_count} quantity balances`,
          amountCell(location.total),
        ]),
        ...data.devices.map<ReportCell[]>((device) => [
          "Devices",
          "",
          device.location_code,
          staffLabel(device.status),
          amountCell(device.current_cost),
        ]),
        ...data.accessories.map<ReportCell[]>((row) => {
          const stock = `${row.quantity}${row.base_unit_symbol ? ` ${row.base_unit_symbol}` : ""}`
          return [
            "Accessories",
            row.sku,
            row.location_code,
            row.transaction_quantity_equivalent && row.active_pack_symbol
              ? `${row.transaction_quantity_equivalent} ${row.active_pack_symbol} → ${stock}`
              : stock,
            amountCell(row.value),
          ]
        }),
        ["Total stock value", "", "", "", amountCell(data.total)],
      ],
    }
  }
  if (report === "receivables" || report === "payables") {
    if (!isPartyBalances(data)) return null
    const search = partySearch.trim().toLocaleLowerCase()
    return {
      headers: ["Customer or supplier", "Entry", "Open"],
      rows: data
        .filter((row) => row.display_name.toLocaleLowerCase().includes(search))
        .map<ReportCell[]>((row) => [
          row.display_name,
          row.entry_kind,
          amountCell(row.open_amount),
        ]),
    }
  }
  if (!isLedgerLines(data)) return null
  return {
    headers: ["Date", "Debit", "Credit", "Memo"],
    rows: data.map<ReportCell[]>((row) => [
      formatBusinessDate(row.transaction_date),
      amountCell(row.debit),
      amountCell(row.credit),
      row.memo,
    ]),
  }
}
