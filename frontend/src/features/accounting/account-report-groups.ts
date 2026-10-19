/**
 * The report groups an account can belong to, with plain names. The codes
 * match the built-in chart of accounts (backend `seed.rs`); the API stores
 * whatever code is sent, and Profit and loss only reads `cogs` (Cost of
 * sales) apart from the account's nature.
 */
export const ACCOUNT_REPORT_GROUPS = [
  { value: "current_assets", label: "Current assets", nature: "asset" },
  {
    value: "current_liabilities",
    label: "Current liabilities",
    nature: "liability",
  },
  { value: "equity", label: "Equity", nature: "equity" },
  { value: "income", label: "Income", nature: "revenue" },
  { value: "cogs", label: "Cost of sales", nature: "expense" },
  {
    value: "operating_expenses",
    label: "Operating expenses",
    nature: "expense",
  },
] as const

/** New accounts are for manual journals, most often an expense. */
export const DEFAULT_ACCOUNT_REPORT_GROUP = "operating_expenses"

/**
 * The groups that fit an account's nature, so an income or asset account
 * cannot land under Cost of sales and change gross profit.
 */
export function reportGroupsForNature(nature: string) {
  return ACCOUNT_REPORT_GROUPS.filter((group) => group.nature === nature)
}

/** The group a new account of this nature starts with. */
export function defaultReportGroup(nature: string): string {
  if (nature === "expense") return DEFAULT_ACCOUNT_REPORT_GROUP
  return reportGroupsForNature(nature)[0]?.value ?? ""
}

/** Older accounts may carry the singular code; it reads the same. */
const REPORT_GROUP_ALIASES: Readonly<Record<string, string>> = {
  operating_expense: "operating_expenses",
}

/**
 * The plain name of a report group code. An unknown code is shown in words
 * ("fixed_assets" reads "Fixed assets") rather than as a raw code.
 */
export function reportGroupLabel(code: string): string {
  const trimmed = code.trim()
  const canonical = REPORT_GROUP_ALIASES[trimmed] ?? trimmed
  const known = ACCOUNT_REPORT_GROUPS.find((group) => group.value === canonical)
  if (known) return known.label
  const words = trimmed.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : ""
}
