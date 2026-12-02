import { describe, expect, it } from "vite-plus/test"

import type { CartLine } from "./sale-lines"
import { itemsShare, nextEvenShare, parseSplitWays } from "./sale-split"

function item(key: string, unitPrice: string): CartLine {
  return {
    key,
    kind: "service",
    service_id: `service-${key}`,
    label: key,
    unit_price: unitPrice,
    price_source: {
      price: unitPrice,
      source_type: "base",
      source_label: "Base price",
      price_group_id: null,
    },
    price_overridden: false,
    price_needs_confirmation: false,
  }
}

describe("split the bill", () => {
  it("reads the ways as a whole number from 2 to 20", () => {
    expect(parseSplitWays(" 3 ")).toBe(3)
    expect(parseSplitWays("1")).toBeNull()
    expect(parseSplitWays("21")).toBeNull()
    expect(parseSplitWays("2.5")).toBeNull()
    expect(parseSplitWays("")).toBeNull()
  })

  it("moves to the next even share as payments are added", () => {
    const amountDue = "100.00"
    expect(nextEvenShare({ amountDue, ways: 3, remaining: "100.00" })).toEqual({
      number: 1,
      amount: "33.34",
    })
    expect(nextEvenShare({ amountDue, ways: 3, remaining: "66.66" })).toEqual({
      number: 2,
      amount: "33.33",
    })
    // A smaller first payment leaves the rest of share 1.
    expect(nextEvenShare({ amountDue, ways: 3, remaining: "80.00" })).toEqual({
      number: 1,
      amount: "13.34",
    })
    expect(nextEvenShare({ amountDue, ways: 3, remaining: "33.33" })).toEqual({
      number: 3,
      amount: "33.33",
    })
    expect(nextEvenShare({ amountDue, ways: 3, remaining: "0.00" })).toBeNull()
  })

  it("charges each guest their items' part, and the last guest what is left", () => {
    const lines = [
      item("tea", "10.00"),
      item("cake", "20.00"),
      item("soup", "10.00"),
    ]
    // Amount due 44.00 includes a service charge and tip over 40.00 of items.
    expect(
      itemsShare({
        amountDue: "44.00",
        lines,
        chosen: new Set(["tea"]),
        settled: new Set(),
        remaining: "44.00",
      })
    ).toBe("11.00")
    expect(
      itemsShare({
        amountDue: "44.00",
        lines,
        chosen: new Set(["soup", "cake"]),
        settled: new Set(["tea"]),
        remaining: "32.99",
      })
    ).toBe("32.99")
    expect(
      itemsShare({
        amountDue: "44.00",
        lines,
        chosen: new Set(),
        settled: new Set(),
        remaining: "44.00",
      })
    ).toBeNull()
    // Never more than is still due.
    expect(
      itemsShare({
        amountDue: "44.00",
        lines,
        chosen: new Set(["cake"]),
        settled: new Set(),
        remaining: "5.00",
      })
    ).toBe("5.00")
  })
})
