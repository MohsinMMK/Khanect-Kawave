import {
  optionalSearchChoice,
  optionalSearchDate,
  optionalSearchText,
} from "@/lib/route-search"
import type { OperationalReportKind } from "@/lib/types"

import { REPORT_PERIODS, type ReportPeriodPreset } from "./report-period"

/**
 * `/reports` search params: the report, a period preset or exact dates and
 * the search. Defaults (Sale lines, All dates) stay out of the URL. A
 * preset stays relative, so a shared "Last 7 days" link means the last
 * seven days on the day it is opened. `location` and `balance` are older
 * links: the page moves them into the open view's filters and drops them.
 */
export type ReportSearch = {
  kind?: OperationalReportKind
  /** Narrows the rows loaded so far (reports have no server search). */
  q?: string
  period?: Exclude<ReportPeriodPreset, "all">
  /** Inclusive shop business dates, `YYYY-MM-DD`; they replace a preset. */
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
  sales_by_item: true,
  sales_by_section: true,
  sales_by_hour: true,
  sales_by_cashier: true,
  sales_by_channel: true,
}

export function isReportKind(value: unknown): value is OperationalReportKind {
  return typeof value === "string" && Object.hasOwn(REPORT_KINDS, value)
}

const PRESETS = REPORT_PERIODS.map((item) => item.value).filter(
  (value): value is Exclude<ReportPeriodPreset, "all"> => value !== "all"
)

export function validateReportSearch(
  search: Record<string, unknown>
): ReportSearch {
  const from = optionalSearchDate(search.from)
  const to = optionalSearchDate(search.to)
  return {
    kind:
      isReportKind(search.kind) && search.kind !== "sales"
        ? search.kind
        : undefined,
    period:
      from || to ? undefined : optionalSearchChoice(search.period, PRESETS),
    from,
    to,
    q: optionalSearchText(search.q),
    location: optionalSearchText(search.location),
    balance: optionalSearchChoice(search.balance, ["payable"] as const),
  }
}
