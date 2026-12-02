/** Ingredients for recipes and option choices (0124): which items, checks, cost. */
import {
  addMoney,
  isQuantityString,
  multiplyMoneyByQuantity,
  quantityPositive,
  zeroMoney,
} from "@/lib/money"
import type { Variant } from "@/lib/types"

/** Largest quantity of one ingredient per unit (the 0124 check). */
const INGREDIENT_QUANTITY_MAX = 1_000_000

/**
 * Items a recipe or option choice may use: counted items kept by quantity.
 * `keep` holds ids already chosen, so a choice since turned off still shows
 * its name; `exclude` is the item whose recipe this is.
 */
export function ingredientCandidates(
  variants: readonly Variant[],
  { exclude, keep = [] }: { exclude?: string; keep?: readonly string[] } = {}
): Variant[] {
  return variants.filter(
    (variant) =>
      variant.id !== exclude &&
      variant.tracking_mode === "quantity" &&
      (variant.stock_mode ?? "counted") === "counted" &&
      (variant.is_active || keep.includes(variant.id))
  )
}

/** The ingredient's stock unit, such as "kg", or nothing for plain units. */
export function ingredientUnit(variant: Variant | undefined): string {
  return variant?.base_unit_symbol || variant?.base_unit_name || ""
}

/**
 * What is wrong with a typed ingredient quantity, or null: above zero, at
 * most four decimal places, as the server checks. Whole-unit items are
 * checked by the server.
 */
export function ingredientQuantityProblem(quantity: string): string | null {
  const text = quantity.trim()
  if (!text) return "Enter how much one unit uses."
  if (!isQuantityString(text) || text.startsWith("-"))
    return "Enter a quantity with up to four decimals."
  if (!quantityPositive(text) || Number(text) > INGREDIENT_QUANTITY_MAX)
    return "Enter a quantity above zero."
  return null
}

/**
 * A recipe's cost estimate from each ingredient's reference cost. The
 * posted cost is the average cost at the sale; `missing` counts the
 * ingredients with no reference cost, which the estimate leaves out.
 */
export function ingredientCostEstimate(
  lines: readonly { ingredientId: string; quantity: string }[],
  variantsById: ReadonlyMap<string, Variant>
): { total: string; missing: number } {
  let total = zeroMoney()
  let missing = 0
  for (const line of lines) {
    if (!line.ingredientId) continue
    const cost = variantsById.get(line.ingredientId)?.reference_cost
    if (!cost || ingredientQuantityProblem(line.quantity)) {
      missing += cost ? 0 : 1
      continue
    }
    try {
      total = addMoney(total, multiplyMoneyByQuantity(cost, line.quantity))
    } catch {
      missing += 1
    }
  }
  return { total, missing }
}
