import {
  Analytics01Icon,
  BookOpen01Icon,
  Calendar03Icon,
  Invoice01Icon,
  Note01Icon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"
import type { ReactNode } from "react"

import type { ReportKind } from "./accounting-model"

/**
 * Accounting's views, its search params and its record layouts. Reports is
 * the default view; accounts and periods are shared databases whose rows
 * open in the side peek (or their full page); the journal and opening
 * balances stay step-by-step tasks (owner decision).
 */
export type AccountingView =
  | "reports"
  | "accounts"
  | "periods"
  | "journal"
  | "opening"
export const ACCOUNTING_VIEW_VALUES = [
  "accounts",
  "periods",
  "journal",
  "opening",
] as const satisfies readonly AccountingView[]
/** One section of the register switch in the title band. */
export type AccountingViewOption = Readonly<{
  value: AccountingView
  label: string
  description: string
  icon: IconSvgElement
}>
export const ACCOUNTING_VIEWS: readonly AccountingViewOption[] = [
  {
    value: "reports",
    label: "Reports",
    description: "Trial balance, profit and loss, balance sheet and more.",
    icon: Analytics01Icon,
  },
  {
    value: "accounts",
    label: "Accounts",
    description: "The chart of accounts.",
    icon: BookOpen01Icon,
  },
  {
    value: "periods",
    label: "Periods",
    description: "The dates your books are open for.",
    icon: Calendar03Icon,
  },
  {
    value: "journal",
    label: "Manual journal",
    description: "Post a journal entry by hand.",
    icon: Note01Icon,
  },
  {
    value: "opening",
    label: "Opening balances",
    description: "Enter balances from before the shop used Kawave.",
    icon: Wallet01Icon,
  },
]

/** The title band every Accounting section shares. */
export const ACCOUNTING_PAGE = {
  title: "Accounting",
  icon: Invoice01Icon,
  moreLabel: "More accounting actions",
}

/**
 * The register switch the accounts and periods registers put in the shell's
 * title band: `view` on phones, `actions` from the tablet breakpoint.
 */
export type AccountingTitleBand = { view?: ReactNode; actions?: ReactNode }

export const ACCOUNT_LAYOUT_STORAGE_KEY = "kawave.accounts.sheet-layout"
export const PERIOD_LAYOUT_STORAGE_KEY = "kawave.periods.sheet-layout"

/** Create sheets kept in the URL, so Back and links close or open them. */
type AccountingTask = "new-period" | "new-account"

/**
 * `/accounting`: `view` (left out for Reports), `q` (the Accounts or Periods
 * search, or the Receivables and Payables name search), `account` or
 * `period` (that record's sheet) and `task` (Open books, also from Home and
 * the command menu, or New account).
 *
 * On Reports the applied scope lives here too, so a report link opens the
 * same statement, Back returns to the last one and a reload keeps it:
 * `report` (Trial balance left out), `asOf` (Trial balance and Balance
 * sheet), `from` and `to` (Profit and loss and General ledger) and `ledger`
 * (the General ledger account). Dates are shop business dates,
 * `YYYY-MM-DD`; a missing one means today, or an open end. Values a report
 * does not use are dropped (`validateAccountingSearch`).
 */
export type AccountingSearch = {
  view?: (typeof ACCOUNTING_VIEW_VALUES)[number]
  q?: string
  account?: string
  period?: string
  task?: AccountingTask
  report?: Exclude<ReportKind, "trial_balance">
  asOf?: string
  from?: string
  to?: string
  ledger?: string
}
