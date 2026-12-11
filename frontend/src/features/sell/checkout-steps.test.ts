import { describe, expect, it } from "vite-plus/test"

import {
  checkoutFirstStage,
  checkoutStageBefore,
  suggestedCash,
} from "./checkout-steps"

describe("checkout steps", () => {
  it("asks for the customer only when the sale does not know one", () => {
    expect(
      checkoutFirstStage({ customerChosen: false, tableService: false })
    ).toBe("customer")
    expect(
      checkoutFirstStage({ customerChosen: true, tableService: false })
    ).toBe("payment")
    // A café's takeaway order is paid for without naming anyone.
    expect(
      checkoutFirstStage({ customerChosen: false, tableService: true })
    ).toBe("payment")
  })

  it("goes back one question, and to the cart from the first", () => {
    expect(checkoutStageBefore("amount", "customer")).toBe("payment")
    expect(checkoutStageBefore("payment", "customer")).toBe("customer")
    expect(checkoutStageBefore("payment", "payment")).toBeNull()
    expect(checkoutStageBefore("customer", "customer")).toBeNull()
  })

  it("offers the notes a customer is likely to hand over", () => {
    const notes = ["10.00", "50.00", "100.00", "200.00", "500.00"]
    expect(suggestedCash("64.00", notes)).toEqual(["70", "100", "500"])
    expect(suggestedCash("224.00", notes)).toEqual(["230", "250", "500"])
    // Exact covers an amount that is already a round note.
    expect(suggestedCash("100.00", notes)).toEqual(["200", "500"])
    expect(suggestedCash("99.50", notes)).toEqual(["100", "200", "500"])
    expect(suggestedCash("", notes)).toEqual([])
    expect(suggestedCash("20.00", [])).toEqual([])
  })
})
