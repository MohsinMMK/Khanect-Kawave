import JsBarcode from "jsbarcode"

/** Shared label geometry and Code 128 checks for printing and item setup. */

export type LabelDimensions = {
  width: number
  height: number
  gap: number
  columns: number
}

export const DEFAULT_DIMENSIONS: LabelDimensions = {
  width: 60,
  height: 40,
  gap: 3,
  columns: 3,
}

export const CSS_PIXELS_PER_MM = 96 / 25.4
export const LABEL_HORIZONTAL_PADDING_MM = 5
export const MIN_BARCODE_MODULE_CSS_PIXELS = 1

export function isCode128Printable(value: string): boolean {
  return value.length > 0 && /^[\x20-\x7e]+$/.test(value)
}

/** Code 128 needs printable ASCII; the label printer rejects anything else. */
export function canPrintAsBarcode(value: string): boolean {
  return isCode128Printable(value)
}

/**
 * Whether `value` stays scannable as Code 128 on the standard 60 mm label,
 * using the same encoder and module rule as the print fit check.
 */
export function fitsStandardLabel(value: string): boolean {
  if (!isCode128Printable(value)) return false
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  try {
    JsBarcode(svg, value, {
      format: "CODE128",
      displayValue: false,
      width: 2,
      margin: 0,
    })
  } catch {
    return false
  }
  const moduleCount = Number.parseFloat(svg.getAttribute("width") ?? "") / 2
  if (!Number.isFinite(moduleCount) || moduleCount <= 0) return true
  const availableWidth =
    (DEFAULT_DIMENSIONS.width - LABEL_HORIZONTAL_PADDING_MM) *
      CSS_PIXELS_PER_MM -
    2
  return availableWidth / moduleCount >= MIN_BARCODE_MODULE_CSS_PIXELS
}
