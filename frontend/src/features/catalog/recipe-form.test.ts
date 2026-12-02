import { describe, expect, it } from "vite-plus/test"

import {
  blankRecipeRow,
  filledRecipeRows,
  recipeProblem,
  recipeRows,
  sameRecipeRows,
  type RecipeRow,
} from "./recipe-form"

const names: Record<string, string> = { beans: "Coffee beans", milk: "Milk" }
const nameOf = (id: string) => names[id] ?? "Removed item"

function row(ingredientId: string, quantity: string): RecipeRow {
  return { ...blankRecipeRow(), ingredientId, quantity }
}

describe("recipe form", () => {
  it("reads a saved recipe into rows", () => {
    expect(
      recipeRows({
        variant_id: "latte",
        lines: [{ ingredient_variant_id: "beans", quantity: "0.0180" }],
      })
    ).toEqual([{ key: "beans", ingredientId: "beans", quantity: "0.018" }])
  })

  it("leaves out blank rows but keeps half-filled ones", () => {
    const rows = [blankRecipeRow(), row("beans", ""), row("", "2")]
    expect(filledRecipeRows(rows)).toHaveLength(2)
  })

  it("names what stops the recipe from saving", () => {
    expect(recipeProblem([blankRecipeRow()], nameOf)).toBeNull()
    expect(recipeProblem([row("", "1")], nameOf)).toBe(
      "Choose an ingredient for each line."
    )
    expect(recipeProblem([row("beans", "1"), row("beans", "2")], nameOf)).toBe(
      "Coffee beans is listed twice."
    )
    expect(recipeProblem([row("milk", "0")], nameOf)).toBe(
      "Milk: Enter a quantity above zero."
    )
    expect(recipeProblem([row("milk", "0.25")], nameOf)).toBeNull()
  })

  it("compares only what would be saved", () => {
    expect(
      sameRecipeRows(
        [row("beans", " 0.018 "), blankRecipeRow()],
        [row("beans", "0.018")]
      )
    ).toBe(true)
    expect(
      sameRecipeRows([row("beans", "0.02")], [row("beans", "0.018")])
    ).toBe(false)
  })
})
