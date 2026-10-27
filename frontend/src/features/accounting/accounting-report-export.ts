import { numberCell, type ExportCell } from "@/lib/export-table"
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

/** One accounting report as a flat sheet: headings and rows of cells. */
export type ReportSheet = {
  headers: string[]
  rows: ExportCell[][]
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
  return accounts.map<ExportCell[]>((account) => [
    section,
    account.code,
    account.name,
    numberCell(account.debit),
    numberCell(account.credit),
    numberCell(account.balance),
  ])
}

/** A statement line without an account: a total, shown in Balance. */
function totalRow(label: string, balance: string): ExportCell[] {
  return [label, "", "", "", "", numberCell(balance)]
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
          numberCell(data.total_debit),
          numberCell(data.total_credit),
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
        ...data.locations.map<ExportCell[]>((location) => [
          "Stock by location",
          location.name,
          location.code,
          `${location.device_count} devices · ${location.accessory_count} quantity balances`,
          numberCell(location.total),
        ]),
        ...data.devices.map<ExportCell[]>((device) => [
          "Devices",
          "",
          device.location_code,
          staffLabel(device.status),
          numberCell(device.current_cost),
        ]),
        ...data.accessories.map<ExportCell[]>((row) => {
          const stock = `${row.quantity}${row.base_unit_symbol ? ` ${row.base_unit_symbol}` : ""}`
          return [
            "Accessories",
            row.sku,
            row.location_code,
            row.transaction_quantity_equivalent && row.active_pack_symbol
              ? `${row.transaction_quantity_equivalent} ${row.active_pack_symbol} → ${stock}`
              : stock,
            numberCell(row.value),
          ]
        }),
        ["Total stock value", "", "", "", numberCell(data.total)],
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
        .map<ExportCell[]>((row) => [
          row.display_name,
          row.entry_kind,
          numberCell(row.open_amount),
        ]),
    }
  }
  if (!isLedgerLines(data)) return null
  return {
    headers: ["Date", "Debit", "Credit", "Memo"],
    rows: data.map<ExportCell[]>((row) => [
      row.posted_at,
      numberCell(row.debit),
      numberCell(row.credit),
      row.memo,
    ]),
  }
}
