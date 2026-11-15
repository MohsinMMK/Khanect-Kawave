import {
  optionalSearchChoice,
  optionalSearchDate,
  optionalSearchText,
} from "@/lib/route-search"

import type { ReportKind } from "./accounting-model"
import {
  ACCOUNTING_VIEW_VALUES,
  type AccountingSearch,
} from "./accounting-views"

/*
 * `/accounting` search params (`AccountingSearch`). Defaults stay out of
 * the URL; values a section or report does not use are dropped, so every
 * link to the same statement reads the same.
 */

/** Every report, typed so a new kind cannot be missed. */
const REPORT_KINDS: Record<ReportKind, true> = {
  trial_balance: true,
  profit_loss: true,
  balance_sheet: true,
  stock: true,
  receivables: true,
  payables: true,
  general_ledger: true,
}

/** The reports the URL names; Trial balance is the default and left out. */
export const REPORT_SEARCH_VALUES = (
  Object.keys(REPORT_KINDS) as ReportKind[]
).filter(
  (kind): kind is Exclude<ReportKind, "trial_balance"> =>
    kind !== "trial_balance"
)

/** Trial balance and Balance sheet read as of one date. */
export function reportUsesAsOf(report: ReportKind) {
  return report === "trial_balance" || report === "balance_sheet"
}

/** Profit and loss and the General ledger cover a date range. */
export function reportUsesRange(report: ReportKind) {
  return report === "profit_loss" || report === "general_ledger"
}

/** Receivables and Payables search the loaded names. */
export function reportUsesNameSearch(report: ReportKind) {
  return report === "receivables" || report === "payables"
}

/** The report a search names, Trial balance when it names none. */
export function searchReport(search: AccountingSearch): ReportKind {
  return search.report ?? "trial_balance"
}

/** A report's applied scope, blanks for what the URL leaves out. */
export type ReportScope = {
  asOf: string
  from: string
  to: string
  ledger: string
}

export function searchScope(search: AccountingSearch): ReportScope {
  return {
    asOf: search.asOf ?? "",
    from: search.from ?? "",
    to: search.to ?? "",
    ledger: search.ledger ?? "",
  }
}

/**
 * The URL patch that shows `report` with `scope`: every report key is set,
 * those the report does not use to undefined, so nothing from another
 * report lingers. The name search (`q`) starts empty.
 */
export function reportSearchPatch(
  report: ReportKind,
  scope: Partial<ReportScope> = {}
): Partial<AccountingSearch> {
  const asOf = reportUsesAsOf(report)
  const range = reportUsesRange(report)
  return {
    report: report === "trial_balance" ? undefined : report,
    asOf: (asOf && scope.asOf) || undefined,
    from: (range && scope.from) || undefined,
    to: (range && scope.to) || undefined,
    ledger: (report === "general_ledger" && scope.ledger) || undefined,
    q: undefined,
  }
}

/**
 * Reads `/accounting` search params. A report's keys stay only on Reports
 * and only for a report that uses them; a range whose From is after its To
 * is dropped whole, as Apply would refuse it.
 */
export function validateAccountingSearch(
  search: Record<string, unknown>
): AccountingSearch {
  const view = optionalSearchChoice(search.view, ACCOUNTING_VIEW_VALUES)
  const task =
    search.task === "new-period" || search.task === "new-account"
      ? search.task
      : undefined
  const q = optionalSearchText(search.q)
  const sectionSearch: AccountingSearch = {
    view,
    q,
    account: optionalSearchText(search.account),
    period: optionalSearchText(search.period),
    task,
  }
  // Another section, or a task that picks one, has no report scope.
  if (view || task) return sectionSearch

  const report: ReportKind =
    optionalSearchChoice(search.report, REPORT_SEARCH_VALUES) ?? "trial_balance"
  let from = optionalSearchDate(search.from)
  let to = optionalSearchDate(search.to)
  if (from && to && from > to) {
    from = undefined
    to = undefined
  }
  return {
    ...sectionSearch,
    ...reportSearchPatch(report, {
      asOf: optionalSearchDate(search.asOf),
      from,
      to,
      ledger: optionalSearchText(search.ledger),
    }),
    q: reportUsesNameSearch(report) ? q : undefined,
  }
}
