import { readableCode } from "@/lib/staff-labels"

/**
 * Why stock changed, for stock corrections, stock counts and transfer losses.
 * The codes are the server's; `label` is the name every register, title and
 * chip shows.
 */
const STOCK_REASONS = [
  { value: "count_correction", label: "Counted stock was wrong" },
  { value: "damage", label: "Damage" },
  { value: "loss", label: "Loss" },
  { value: "found_stock", label: "Found stock" },
  { value: "other", label: "Other" },
] as const

type StockReasonCode = (typeof STOCK_REASONS)[number]["value"]

/** The reason's name, such as "Other"; an unknown code reads as words. */
export function stockReasonName(code: string): string {
  return (
    STOCK_REASONS.find((reason) => reason.value === code)?.label ??
    readableCode(code)
  )
}

/** Filter choices: the names as the register shows them. */
export const STOCK_REASON_FILTER_OPTIONS = STOCK_REASONS.map((reason) => ({
  value: reason.value,
  label: reason.label,
}))

/** Picker choices for these codes, in this order; Other asks for its note. */
export function stockReasonPickerOptions(
  codes: readonly StockReasonCode[] = STOCK_REASONS.map(
    (reason) => reason.value
  )
) {
  return codes.map((code) => ({
    value: code,
    label: code === "other" ? "Other (note required)" : stockReasonName(code),
  }))
}
