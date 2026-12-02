import { readableCode } from "@/lib/staff-labels"

/**
 * Why stock changed, for stock corrections, stock counts and transfer losses.
 * The codes are the server's; `label` is the name every register, title and
 * chip shows. Waste, staff meal and comp are stock corrections only, and
 * only take stock out.
 */
const STOCK_REASONS = [
  { value: "count_correction", label: "Counted stock was wrong" },
  { value: "damage", label: "Damage" },
  { value: "loss", label: "Loss" },
  { value: "found_stock", label: "Found stock" },
  { value: "waste", label: "Waste" },
  { value: "staff_meal", label: "Staff meal" },
  { value: "comp", label: "Comp (given away)" },
  { value: "other", label: "Other" },
] as const

type StockReasonCode = (typeof STOCK_REASONS)[number]["value"]

/** Reasons that only take stock out, on stock corrections. */
export const STOCK_OUT_ONLY_REASONS: readonly StockReasonCode[] = [
  "waste",
  "staff_meal",
  "comp",
]

/** Every reason a stock correction may use. */
export const ADJUSTMENT_REASON_CODES: readonly StockReasonCode[] =
  STOCK_REASONS.map((reason) => reason.value)

/** Reasons a stock count uses: no waste, staff meal or comp. */
const COUNT_REASON_CODES: readonly StockReasonCode[] =
  ADJUSTMENT_REASON_CODES.filter(
    (code) => !STOCK_OUT_ONLY_REASONS.includes(code)
  )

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
  codes: readonly StockReasonCode[] = COUNT_REASON_CODES
) {
  return codes.map((code) => ({
    value: code,
    label: code === "other" ? "Other (note required)" : stockReasonName(code),
  }))
}
