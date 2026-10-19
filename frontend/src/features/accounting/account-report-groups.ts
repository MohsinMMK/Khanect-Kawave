/**
 * The report groups an account can belong to, with plain names. The codes
 * match the built-in chart of accounts (backend `seed.rs`); the API stores
 * whatever code is sent, and Profit and loss only reads `cogs` (Cost of
 * sales) apart from the account's nature.
 */
export const ACCOUNT_REPORT_GROUPS = [
  { value: "current_assets", label: "Current assets" },
  { value: "current_liabilities", label: "Current liabilities" },
  { value: "equity", label: "Equity" },
  { value: "income", label: "Income" },
  { value: "cogs", label: "Cost of sales" },
  { value: "operating_expenses", label: "Operating expenses" },
] as const

/** New accounts are for manual journals, most often an expense. */
export const DEFAULT_ACCOUNT_REPORT_GROUP = "operating_expenses"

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
