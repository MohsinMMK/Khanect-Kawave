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
/** Bars stop widening past this, so a short code keeps its quiet zones. */
export const MAX_BARCODE_MODULE_MM = 0.5
/** Labels this short (56 × 13 rolls) put the barcode beside the copy. */
export const STRIP_LABEL_MAX_HEIGHT_MM = 16
/** The barcode column on a strip label. */
export const STRIP_BARCODE_WIDTH_MM = 22

/** CSS pixels across that a label of this size gives its barcode. */
export function barcodeAreaWidth(
  dimensions: Pick<LabelDimensions, "width" | "height">
): number {
  const widthMm =
    dimensions.height <= STRIP_LABEL_MAX_HEIGHT_MM
      ? STRIP_BARCODE_WIDTH_MM
      : Math.max(0, dimensions.width - LABEL_HORIZONTAL_PADDING_MM)
  // Less the label's 1 px border on each side.
  return widthMm * CSS_PIXELS_PER_MM - 2
}

export function isCode128Printable(value: string): boolean {
  return value.length > 0 && /^[\x20-\x7e]+$/.test(value)
}

/** Code 128 needs printable ASCII; the label printer rejects anything else. */
export function canPrintAsBarcode(value: string): boolean {
  return isCode128Printable(value)
}
