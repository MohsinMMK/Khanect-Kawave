import type { LabelPrinter, LabelRoll } from "@/lib/types"

/**
 * Label printer brands offered as suggestions. Any other brand can be
 * typed: the list only saves typing.
 */
export const LABEL_PRINTER_BRANDS = [
  "Xprinter",
  "Zebra",
  "TSC",
  "Godex",
  "Brother",
  "DYMO",
  "Rongta",
  "HPRT",
  "Munbyn",
  "iDPRT",
  "Citizen",
  "Honeywell",
  "SATO",
  "Argox",
  "Gainscha",
] as const

/**
 * Printers are sold by print-head width in inches; this is the widest strip
 * each one prints, in millimetres.
 */
export const LABEL_PRINT_WIDTHS = [
  { inches: 2, mm: 54 },
  { inches: 3, mm: 80 },
  { inches: 4, mm: 108 },
] as const

/**
 * Roll sizes sold for shop labels; `across` labels sit side by side. The
 * short ones are jewellery tags (56 × 13), DYMO (51 × 19, 57 × 32) and
 * Brother DK (54 × 17, 62 × 29) sizes.
 */
export const COMMON_LABEL_ROLLS: readonly LabelRoll[] = [
  { width_mm: 30, height_mm: 20, gap_mm: 2, across: 1 },
  { width_mm: 51, height_mm: 19, gap_mm: 2, across: 1 },
  { width_mm: 54, height_mm: 17, gap_mm: 2, across: 1 },
  { width_mm: 56, height_mm: 13, gap_mm: 2, across: 1 },
  { width_mm: 57, height_mm: 32, gap_mm: 2, across: 1 },
  { width_mm: 62, height_mm: 29, gap_mm: 3, across: 1 },
  { width_mm: 40, height_mm: 30, gap_mm: 2, across: 1 },
  { width_mm: 50, height_mm: 25, gap_mm: 2, across: 1 },
  { width_mm: 50, height_mm: 30, gap_mm: 2, across: 1 },
  { width_mm: 58, height_mm: 40, gap_mm: 2, across: 1 },
  { width_mm: 60, height_mm: 40, gap_mm: 3, across: 1 },
  { width_mm: 70, height_mm: 50, gap_mm: 3, across: 1 },
  { width_mm: 100, height_mm: 50, gap_mm: 3, across: 1 },
  { width_mm: 100, height_mm: 70, gap_mm: 3, across: 1 },
  { width_mm: 40, height_mm: 30, gap_mm: 2, across: 2 },
  { width_mm: 32, height_mm: 25, gap_mm: 2, across: 3 },
]

/** The server's limits (migration 0099), checked here first. */
export const LABEL_ROLL_LIMITS = {
  width: { min: 15, max: 120 },
  height: { min: 10, max: 150 },
  gap: { min: 0, max: 20 },
  across: { min: 1, max: 4 },
  row: 120,
  rolls: 20,
  printers: 20,
  brand: 60,
  model: 80,
} as const

/** The width of one row of labels on the liner, gaps between them included. */
export function rollRowWidth(roll: LabelRoll) {
  return roll.width_mm * roll.across + roll.gap_mm * (roll.across - 1)
}

/** A millimetre value without trailing zeros: 2.5, 50. */
export function formatMm(value: number) {
  return String(Number(value.toFixed(2)))
}

/** "Xprinter XP-420B", or the brand alone. */
export function labelPrinterName(
  printer: Pick<LabelPrinter, "brand" | "model">
) {
  return printer.model ? `${printer.brand} ${printer.model}` : printer.brand
}

/** True when two rolls are the same size and layout. */
export function sameRoll(a: LabelRoll, b: LabelRoll) {
  return (
    a.width_mm === b.width_mm &&
    a.height_mm === b.height_mm &&
    a.gap_mm === b.gap_mm &&
    a.across === b.across
  )
}
