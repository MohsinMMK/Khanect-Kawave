import {
  Analytics01Icon,
  BookOpen01Icon,
  Calendar03Icon,
  Note01Icon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import type { RegisterViewDefinition } from "@/components/register-view-tabs"

/**
 * Accounting's views, its search params and its record layouts. Reports is
 * the default view; accounts and periods are registers whose rows open a
 * record sheet (or its full page); the journal and opening balances stay
 * step-by-step tasks (owner decision).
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
export const ACCOUNTING_VIEWS: readonly RegisterViewDefinition<AccountingView>[] =
  [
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
export const DEFAULT_ACCOUNTING_TABS: readonly AccountingView[] = [
  "reports",
  "accounts",
  "periods",
  "journal",
  "opening",
]
export const ACCOUNTING_TABS_STORAGE_KEY = "kawave.accounting.tabs"
export const ACCOUNT_LAYOUT_STORAGE_KEY = "kawave.accounts.sheet-layout"
export const PERIOD_LAYOUT_STORAGE_KEY = "kawave.periods.sheet-layout"

/** Create sheets kept in the URL, so Back and links close or open them. */
export type AccountingTask = "new-period" | "new-account"

/**
 * `/accounting`: `view` (left out for Reports), `q` (the Accounts or Periods
 * search), `account` or `period` (that record's sheet) and `task` (Open
 * books, also from Home and the command menu, or New account).
 */
export type AccountingSearch = {
  view?: (typeof ACCOUNTING_VIEW_VALUES)[number]
  q?: string
  account?: string
  period?: string
  task?: AccountingTask
}
