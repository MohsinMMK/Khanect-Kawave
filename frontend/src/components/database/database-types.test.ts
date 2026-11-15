import { describe, expect, it } from "vite-plus/test"

import {
  DATABASE_TYPES,
  addDays,
  compareTyped,
  dayOf,
  isChecked,
  ruleValueComplete,
  typeOperator,
  typeOperators,
} from "./database-types"

const today = "2026-11-14"
const context = { today }

function passes(
  type: keyof typeof DATABASE_TYPES,
  op: string,
  value: Parameters<(typeof DATABASE_TYPES)["text"]["test"]>[1],
  ruleValue?: Parameters<(typeof DATABASE_TYPES)["text"]["test"]>[2],
  options?: { value: string; label: string }[]
) {
  return DATABASE_TYPES[type].test(op, value, ruleValue, { today, options })
}

describe("type operators", () => {
  it("offers each type its own operators in menu order", () => {
    const ids = (type: keyof typeof DATABASE_TYPES) =>
      typeOperators(type).map((operator) => operator.id)
    expect(ids("text")).toEqual([
      "contains",
      "not_contains",
      "is",
      "is_not",
      "starts_with",
      "empty",
      "not_empty",
    ])
    expect(ids("money")).toEqual([
      "eq",
      "ne",
      "gt",
      "gte",
      "lt",
      "lte",
      "empty",
      "not_empty",
    ])
    expect(ids("select")).toEqual(["any_of", "none_of", "empty", "not_empty"])
    expect(ids("tags")).toEqual([
      "contains_any",
      "contains_all",
      "not_contains",
      "empty",
      "not_empty",
    ])
    expect(ids("checkbox")).toEqual(["checked", "unchecked"])
    expect(ids("date")).toContain("past_days")
  })

  it("labels figure operators with their signs", () => {
    expect(typeOperator("number", "gte")?.label).toBe("≥")
    expect(typeOperator("number", "nope")).toBeUndefined()
  })

  it("treats a rule without its value as incomplete", () => {
    const contains = typeOperator("text", "contains")!
    expect(ruleValueComplete(contains, "")).toBe(false)
    expect(ruleValueComplete(contains, " red ")).toBe(true)
    expect(ruleValueComplete(typeOperator("text", "empty")!, undefined)).toBe(
      true
    )
    expect(ruleValueComplete(typeOperator("select", "any_of")!, [])).toBe(false)
    expect(ruleValueComplete(typeOperator("date", "past_days")!, 0)).toBe(true)
    expect(ruleValueComplete(typeOperator("money", "gt")!, "abc")).toBe(false)
  })
})

describe("text rules", () => {
  it("matches case-blind", () => {
    expect(passes("text", "contains", "iPhone 15 Red", "red")).toBe(true)
    expect(passes("text", "not_contains", "iPhone 15 Red", "blue")).toBe(true)
    expect(passes("text", "is", "Ahmed", "ahmed")).toBe(true)
    expect(passes("text", "is_not", "Ahmed", "ahmed")).toBe(false)
    expect(passes("text", "starts_with", "Samsung A55", "sam")).toBe(true)
  })

  it("counts blank text as empty", () => {
    expect(passes("text", "empty", "  ")).toBe(true)
    expect(passes("text", "empty", null)).toBe(true)
    expect(passes("text", "not_empty", "x")).toBe(true)
  })
})

describe("figure and money rules", () => {
  it("compares numbers by size, not as text", () => {
    expect(passes("number", "gt", "10", "9")).toBe(true)
    expect(passes("number", "lte", 3, "3")).toBe(true)
    expect(passes("number", "eq", "", "0")).toBe(false)
    expect(passes("number", "empty", "")).toBe(true)
  })

  it("compares money exactly", () => {
    expect(passes("money", "eq", "12.50", "12.5")).toBe(true)
    expect(passes("money", "gt", "0.30", "0.29")).toBe(true)
    expect(passes("money", "ne", "100.00", "100")).toBe(false)
    expect(compareTyped("money", "0.1", "0.10", "asc")).toBe(0)
  })
})

describe("date rules", () => {
  it("reads business dates and moves days on the calendar", () => {
    expect(dayOf("2026-11-14")).toBe("2026-11-14")
    expect(dayOf(42)).toBeNull()
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28")
  })

  it("compares against the shop's today", () => {
    expect(passes("date", "before", "2026-11-13", today)).toBe(true)
    expect(passes("date", "on_or_after", today, today)).toBe(true)
    expect(passes("date", "past_days", "2026-11-08", 7)).toBe(true)
    expect(passes("date", "past_days", "2026-11-06", 7)).toBe(false)
    expect(passes("date", "next_days", "2026-11-20", 7)).toBe(true)
    expect(passes("date", "next_days", "2026-11-13", 7)).toBe(false)
    expect(passes("date", "empty", null)).toBe(true)
  })
})

describe("choice and list rules", () => {
  const options = [
    { value: "open", label: "Open" },
    { value: "paid", label: "Paid" },
  ]

  it("matches a select by value or label", () => {
    expect(passes("select", "any_of", "open", ["open"], options)).toBe(true)
    expect(passes("status", "any_of", "Paid", ["paid"], options)).toBe(true)
    expect(passes("select", "none_of", "open", ["open"], options)).toBe(false)
  })

  it("matches tags any, all and none", () => {
    const tags = ["red", "used"]
    expect(passes("tags", "contains_any", tags, ["used", "new"])).toBe(true)
    expect(passes("tags", "contains_all", tags, ["used", "new"])).toBe(false)
    expect(passes("tags", "not_contains", tags, ["new"])).toBe(true)
    expect(passes("relation", "empty", [])).toBe(true)
  })

  it("sorts choices in their options' order", () => {
    expect(compareTyped("status", "paid", "open", "asc", options)).toBe(1)
  })
})

describe("checkbox", () => {
  it("reads blank, No, false and 0 as unchecked", () => {
    expect(isChecked("Yes")).toBe(true)
    expect(isChecked("")).toBe(false)
    expect(isChecked("No")).toBe(false)
    expect(isChecked(0)).toBe(false)
    expect(passes("checkbox", "unchecked", null)).toBe(true)
  })

  it("sorts unchecked first and never as blank", () => {
    expect(compareTyped("checkbox", "Yes", "", "asc")).toBeGreaterThan(0)
  })
})

describe("compareTyped", () => {
  it("puts blanks last in both directions", () => {
    expect(compareTyped("number", "", "5", "asc")).toBe(1)
    expect(compareTyped("number", "", "5", "desc")).toBe(1)
    expect(compareTyped("number", "2", "10", "asc")).toBeLessThan(0)
    expect(compareTyped("number", "2", "10", "desc")).toBeGreaterThan(0)
  })

  it("orders text for people", () => {
    expect(compareTyped("text", "Item 9", "item 10", "asc")).toBeLessThan(0)
  })

  it("passes context today to a rule", () => {
    expect(DATABASE_TYPES.date.test("is", today, today, context)).toBe(true)
  })
})
