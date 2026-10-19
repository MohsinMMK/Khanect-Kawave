import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"
import type { OperationalReportKind } from "@/lib/types"

import { REPORT_PERIODS, type ReportPeriodPreset } from "./report-period"

/**
 * `/reports` search params: the report tab, a period preset or exact
 * dates, the location and the Money owed side. Defaults (Sales by item,
 * All dates, all locations, Customers owe you) stay out of the URL. A
 * preset stays relative, so a shared "Last 7 days" link means the last
 * seven days on the day it is opened.
 */
export type ReportSearch = {
  kind?: OperationalReportKind
  period?: Exclude<ReportPeriodPreset, "all">
  /** Inclusive Qatar business dates, `YYYY-MM-DD`; they replace a preset. */
  from?: string
  to?: string
  location?: string
  balance?: "payable"
}

// Every report kind; typed against the API so a new kind cannot be missed.
const REPORT_KINDS: Record<OperationalReportKind, true> = {
  sales: true,
  purchases: true,
  returns: true,
  dues: true,
  shifts: true,
  audit: true,
  stock_age: true,
}

export function isReportKind(value: unknown): value is OperationalReportKind {
  return typeof value === "string" && Object.hasOwn(REPORT_KINDS, value)
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

function optionalDate(value: unknown): string | undefined {
  return typeof value === "string" && DATE_ONLY.test(value) ? value : undefined
}

const PRESETS = REPORT_PERIODS.map((item) => item.value).filter(
  (value): value is Exclude<ReportPeriodPreset, "all"> => value !== "all"
)

export function validateReportSearch(
  search: Record<string, unknown>
): ReportSearch {
  const from = optionalDate(search.from)
  const to = optionalDate(search.to)
  return {
    kind:
      isReportKind(search.kind) && search.kind !== "sales"
        ? search.kind
        : undefined,
    period:
      from || to ? undefined : optionalSearchChoice(search.period, PRESETS),
    from,
    to,
    location: optionalSearchText(search.location),
    balance: optionalSearchChoice(search.balance, ["payable"] as const),
  }
}
