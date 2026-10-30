import {
  addQuantity,
  isQuantityString,
  quantityPositive,
  subQuantity,
} from "@/lib/money"

/**
 * The missing quantity on a short line, such as "2.5000" for a change or
 * variance of "-2.5"; null when the line is not short. Exact, never a float.
 */
export function shortageOf(change: string): string | null {
  if (!isQuantityString(change)) return null
  const shortage = subQuantity("0", change.trim())
  return quantityPositive(shortage) ? shortage : null
}

/**
 * True when the batch quantities add up to exactly the shortage. Check each
 * quantity with `quantityPositive` first.
 */
export function batchesCoverShortage(
  quantities: readonly string[],
  shortage: string
): boolean {
  const allocated = quantities.reduce(
    (sum, quantity) => addQuantity(sum, quantity.trim()),
    "0"
  )
  return subQuantity(allocated, shortage) === "0.0000"
}
