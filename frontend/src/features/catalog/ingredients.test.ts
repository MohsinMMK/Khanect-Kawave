import { describe, expect, it } from "vite-plus/test"

import type { Variant } from "@/lib/types"

import {
  ingredientCandidates,
  ingredientCostEstimate,
  ingredientQuantityProblem,
} from "./ingredients"

function variant(patch: Partial<Variant> & { id: string }): Variant {
  return {
    tracking_mode: "quantity",
    stock_mode: "counted",
    is_active: true,
    ...patch,
  } as Variant
}

const BEANS = variant({ id: "beans", reference_cost: "60.00" })
const MILK = variant({ id: "milk", reference_cost: "6.50" })
const LATTE = variant({ id: "latte", stock_mode: "made_to_order" })
const PHONE = variant({ id: "phone", tracking_mode: "serial" })
const OLD = variant({ id: "old", is_active: false })

describe("ingredient picker helpers", () => {
  it("offers counted, quantity-kept, active items other than the dish", () => {
    const all = [BEANS, MILK, LATTE, PHONE, OLD]
    expect(
      ingredientCandidates(all, { exclude: "milk" }).map((entry) => entry.id)
    ).toEqual(["beans"])
    expect(
      ingredientCandidates(all, { keep: ["old"] }).map((entry) => entry.id)
    ).toEqual(["beans", "milk", "old"])
  })

  it("checks a quantity like the server", () => {
    expect(ingredientQuantityProblem(" ")).toBe("Enter how much one unit uses.")
    expect(ingredientQuantityProblem("0.12345")).toBe(
      "Enter a quantity with up to four decimals."
    )
    expect(ingredientQuantityProblem("-1")).toBe(
      "Enter a quantity with up to four decimals."
    )
    expect(ingredientQuantityProblem("0")).toBe("Enter a quantity above zero.")
    expect(ingredientQuantityProblem("0.018")).toBeNull()
  })

  it("estimates the cost and counts ingredients without one", () => {
    const byId = new Map(
      [BEANS, MILK, OLD].map((entry) => [entry.id, entry] as const)
    )
    expect(
      ingredientCostEstimate(
        [
          { ingredientId: "beans", quantity: "0.018" },
          { ingredientId: "milk", quantity: "0.2" },
          { ingredientId: "old", quantity: "1" },
          { ingredientId: "", quantity: "" },
        ],
        byId
      )
    ).toEqual({ total: "2.38", missing: 1 })
  })
})
