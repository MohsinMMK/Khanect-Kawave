import {
  moneyEqual,
  moneyPositive,
  parseStaffMoney,
  zeroMoney,
} from "@/lib/money"
import { isRecord } from "@/lib/utils"
import type {
  AccountBalance,
  BalanceSheet,
  LedgerLine,
  PartyBalance,
  ProfitAndLoss,
  StockValuation,
  TrialBalance,
} from "@/lib/types"

/** Staff input above zero at the shop currency's minor units. */
export function positiveAmount(value: string) {
  const amount = parseStaffMoney(value)
  return amount !== null && moneyPositive(amount)
}

/** A typed debit or credit as a canonical amount; blank reads as zero. */
export function journalAmount(value: string): string | null {
  return parseStaffMoney(value.trim() || zeroMoney())
}

/** One side above zero and the other zero, at any currency's minor units. */
export function validJournalSide(debit: string, credit: string) {
  const debitAmount = journalAmount(debit)
  const creditAmount = journalAmount(credit)
  if (debitAmount === null || creditAmount === null) return false
  return (
    (moneyPositive(debitAmount) && moneyEqual(creditAmount, zeroMoney())) ||
    (moneyPositive(creditAmount) && moneyEqual(debitAmount, zeroMoney()))
  )
}

export type ReportKind =
  | "trial_balance"
  | "profit_loss"
  | "balance_sheet"
  | "stock"
  | "receivables"
  | "payables"
  | "general_ledger"

export const REPORTS: {
  value: ReportKind
  label: string
  description: string
}[] = [
  {
    value: "trial_balance",
    label: "Trial balance",
    description: "Account debits and credits as of one date.",
  },
  {
    value: "profit_loss",
    label: "Profit and loss",
    description: "Income, cost of sales, and expenses across a date range.",
  },
  {
    value: "balance_sheet",
    label: "Balance sheet",
    description:
      "Assets, liabilities, equity, and unclosed result as of one date.",
  },
  {
    value: "stock",
    label: "Stock valuation",
    description: "Current device and average-cost accessory valuation.",
  },
  {
    value: "receivables",
    label: "Receivables",
    description: "Amounts customers still owe you now.",
  },
  {
    value: "payables",
    label: "Payables",
    description: "Amounts you still owe suppliers now.",
  },
  {
    value: "general_ledger",
    label: "General ledger",
    description: "Entries for one account across a date range.",
  },
]

function hasMoney(value: unknown): value is string {
  return typeof value === "string"
}

function isAccountBalance(value: unknown): value is AccountBalance {
  return (
    isRecord(value) &&
    typeof value.account_id === "string" &&
    typeof value.code === "string" &&
    typeof value.name === "string" &&
    hasMoney(value.debit) &&
    hasMoney(value.credit) &&
    hasMoney(value.balance)
  )
}

function isAccountBalanceList(value: unknown): value is AccountBalance[] {
  return Array.isArray(value) && value.every(isAccountBalance)
}

export function isTrialBalance(value: unknown): value is TrialBalance {
  return (
    isRecord(value) &&
    isAccountBalanceList(value.accounts) &&
    hasMoney(value.total_debit) &&
    hasMoney(value.total_credit)
  )
}

export function isProfitAndLoss(value: unknown): value is ProfitAndLoss {
  return (
    isRecord(value) &&
    isAccountBalanceList(value.income) &&
    isAccountBalanceList(value.cogs) &&
    isAccountBalanceList(value.expenses) &&
    hasMoney(value.gross_profit) &&
    hasMoney(value.net_result)
  )
}

export function isBalanceSheet(value: unknown): value is BalanceSheet {
  return (
    isRecord(value) &&
    isAccountBalanceList(value.assets) &&
    isAccountBalanceList(value.liabilities) &&
    isAccountBalanceList(value.equity) &&
    hasMoney(value.current_result) &&
    hasMoney(value.total_assets) &&
    hasMoney(value.total_liabilities_and_equity)
  )
}

export function isStockValuation(value: unknown): value is StockValuation {
  return (
    isRecord(value) &&
    isRecord(value.location_context) &&
    typeof value.location_context.id === "string" &&
    typeof value.location_context.code === "string" &&
    typeof value.location_context.name === "string" &&
    value.location_context.allocation_status === "persisted_location_routing" &&
    Array.isArray(value.locations) &&
    Array.isArray(value.devices) &&
    Array.isArray(value.accessories) &&
    hasMoney(value.device_total) &&
    hasMoney(value.accessory_total) &&
    hasMoney(value.total)
  )
}

export function isPartyBalances(value: unknown): value is PartyBalance[] {
  return (
    Array.isArray(value) &&
    value.every(
      (row) =>
        isRecord(row) &&
        typeof row.party_id === "string" &&
        typeof row.display_name === "string" &&
        hasMoney(row.open_amount)
    )
  )
}

export function isLedgerLines(value: unknown): value is LedgerLine[] {
  return (
    Array.isArray(value) &&
    value.every(
      (row) =>
        isRecord(row) &&
        typeof row.journal_id === "string" &&
        typeof row.transaction_date === "string" &&
        typeof row.posted_at === "string" &&
        hasMoney(row.debit) &&
        hasMoney(row.credit)
    )
  )
}
