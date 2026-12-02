/**
 * The recipe form's rows and checks (build step P5), kept apart from the tab
 * so they can be tested. The checks follow the server's
 * (`backend/src/domain/recipes.rs`): an ingredient on each line, none twice,
 * and a quantity above zero with up to four decimals.
 */
import { displayQuantity } from "@/lib/money"
import type { Recipe } from "@/lib/types"

import { ingredientQuantityProblem } from "./ingredients"

/** At most this many ingredients in one recipe (the server's limit). */
export const RECIPE_LINES_MAX = 40

export type RecipeRow = { key: string; ingredientId: string; quantity: string }

let nextRowKey = 0
/** A blank recipe line. */
export function blankRecipeRow(): RecipeRow {
  nextRowKey += 1
  return { key: `recipe-row-${nextRowKey}`, ingredientId: "", quantity: "" }
}

/** The saved recipe's lines as form rows. */
export function recipeRows(recipe: Recipe): RecipeRow[] {
  return recipe.lines.map((line) => ({
    key: line.ingredient_variant_id,
    ingredientId: line.ingredient_variant_id,
    quantity: displayQuantity(line.quantity),
  }))
}

/** Rows with neither an ingredient nor a quantity are left out. */
export function filledRecipeRows(rows: readonly RecipeRow[]) {
  return rows.filter(
    (row) => row.ingredientId !== "" || row.quantity.trim() !== ""
  )
}

/** What stops the recipe from saving, or null. */
export function recipeProblem(
  rows: readonly RecipeRow[],
  nameOf: (id: string) => string
): string | null {
  const seen = new Set<string>()
  for (const row of filledRecipeRows(rows)) {
    if (!row.ingredientId) return "Choose an ingredient for each line."
    const name = nameOf(row.ingredientId)
    if (seen.has(row.ingredientId)) return `${name} is listed twice.`
    seen.add(row.ingredientId)
    const problem = ingredientQuantityProblem(row.quantity)
    if (problem) return `${name}: ${problem}`
  }
  return null
}

/** True when both sets of rows would save the same recipe. */
export function sameRecipeRows(
  left: readonly RecipeRow[],
  right: readonly RecipeRow[]
) {
  const shape = (rows: readonly RecipeRow[]) =>
    JSON.stringify(
      filledRecipeRows(rows).map((row) => [
        row.ingredientId,
        row.quantity.trim(),
      ])
    )
  return shape(left) === shape(right)
}
