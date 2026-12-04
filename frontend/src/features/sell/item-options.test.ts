import { describe, expect, it } from "vite-plus/test"

import type { OptionGroup, ResolvedPrice } from "@/lib/types"

import {
  chosenOptions,
  groupNeeds,
  groupRule,
  lineOptionsKey,
  optionsKey,
  optionsSummary,
  optionsTotal,
  productOptionGroups,
  resolvedWithOptions,
  restoreHeldOptions,
  withChangedOptions,
  withOptionsPrice,
} from "./item-options"

const milk: OptionGroup = {
  id: "g-milk",
  name: "Milk",
  min_choices: 1,
  max_choices: 1,
  choices: [
    { id: "c-full", name: "Full fat", price: "0.00" },
    { id: "c-oat", name: "Oat milk", price: "3.00" },
  ],
  product_ids: ["p-coffee"],
}
const extras: OptionGroup = {
  id: "g-extras",
  name: "Extras",
  min_choices: 0,
  max_choices: 3,
  choices: [
    { id: "c-shot", name: "Extra shot", price: "4.00" },
    { id: "c-vanilla", name: "Vanilla syrup", price: "2.00" },
  ],
  product_ids: ["p-coffee", "p-tea"],
}
const empty: OptionGroup = {
  id: "g-empty",
  name: "Empty",
  min_choices: 0,
  max_choices: 1,
  choices: [],
  product_ids: ["p-coffee"],
}

const savedPrice = (price: string | null): ResolvedPrice => ({
  price,
  source_type: "base",
  source_label: "Base price",
  price_group_id: null,
})

describe("item options", () => {
  it("finds a product's groups with choices, in the shop's order", () => {
    const groups = [milk, extras, empty]
    expect(productOptionGroups(groups, "p-coffee")).toEqual([milk, extras])
    expect(productOptionGroups(groups, "p-tea")).toEqual([extras])
    expect(productOptionGroups(groups, "p-cake")).toEqual([])
    expect(productOptionGroups(undefined, "p-coffee")).toEqual([])
    expect(productOptionGroups(groups, undefined)).toEqual([])
  })

  it("keys a set of choices like the server: distinct, sorted and empty for none", () => {
    expect(optionsKey(["c-shot", "c-oat", "c-shot"])).toBe("c-oat,c-shot")
    expect(optionsKey([])).toBe("")
    const oat = { id: "c-oat", group: "Milk", name: "Oat milk", price: "3.00" }
    expect(lineOptionsKey({ kind: "accessory", options: [oat] })).toBe("c-oat")
    expect(lineOptionsKey({ kind: "accessory" })).toBe("")
    expect(lineOptionsKey({ kind: "service", options: [oat] })).toBe("")
  })

  it("collects chosen options in menu order, totals and summarises them", () => {
    const chosen = chosenOptions([milk, extras], {
      "g-extras": ["c-vanilla", "c-shot"],
      "g-milk": ["c-oat"],
    })
    expect(chosen.map((option) => option.id)).toEqual([
      "c-oat",
      "c-shot",
      "c-vanilla",
    ])
    expect(chosen[0]).toEqual({
      id: "c-oat",
      group: "Milk",
      name: "Oat milk",
      price: "3.00",
    })
    expect(optionsTotal(chosen)).toBe("9.00")
    expect(optionsTotal([])).toBe("0.00")
    expect(optionsSummary(chosen)).toBe("Oat milk, Extra shot, Vanilla syrup")
    expect(optionsSummary(undefined)).toBe("")
  })

  it("says what a group still needs and describes its rule", () => {
    expect(groupNeeds(milk, undefined)).toBe("Choose Milk.")
    expect(groupNeeds(milk, ["c-oat"])).toBeNull()
    expect(groupNeeds(extras, [])).toBeNull()
    const pick2 = { ...extras, min_choices: 2, max_choices: 2 }
    expect(groupNeeds(pick2, ["c-shot"])).toBe("Choose at least 2 for Extras.")
    expect(groupNeeds(pick2, ["a", "b", "c"])).toBe(
      "Choose at most 2 for Extras."
    )
    expect(groupRule(milk)).toBe("Required")
    expect(groupRule({ ...milk, min_choices: 0 })).toBe("Optional")
    expect(groupRule(extras)).toBe("Optional · up to 3")
    expect(groupRule(pick2)).toBe("Choose 2")
    expect(groupRule({ ...extras, min_choices: 1 })).toBe("Choose 1 to 3")
  })

  it("swaps a line's options, keeping a changed price's change", () => {
    const oat = chosenOptions([milk], { "g-milk": ["c-oat"] })
    const shot = chosenOptions([extras], { "g-extras": ["c-shot"] })
    // 16.00 with oat milk (+3.00), its price changed to 18.00.
    const line = {
      unit_price: "18.00",
      price_source: savedPrice("19.00"),
      options: oat,
    }
    const changed = withChangedOptions(line, shot)
    expect(changed.unit_price).toBe("19.00")
    expect(changed.price_source.price).toBe("20.00")
    expect(changed.options).toEqual(shot)
    const plain = withChangedOptions(line, [])
    expect(plain.unit_price).toBe("15.00")
    expect(plain.options).toEqual([])
    expect(
      withChangedOptions(
        { unit_price: "16.00", price_source: savedPrice(null) },
        oat
      ).unit_price
    ).toBe("19.00")
  })

  it("adds the options to the unit and saved prices", () => {
    const options = chosenOptions([milk, extras], {
      "g-milk": ["c-oat"],
      "g-extras": ["c-shot"],
    })
    const line = withOptionsPrice(
      { unit_price: "16.00", price_source: savedPrice("16.00") },
      options
    )
    expect(line.unit_price).toBe("23.00")
    expect(line.price_source.price).toBe("23.00")
    expect(line.options).toEqual(options)
    expect(
      withOptionsPrice(
        { unit_price: "16.00", price_source: savedPrice(null) },
        options
      ).price_source.price
    ).toBeNull()
    expect(resolvedWithOptions(savedPrice("16.00"), options).price).toBe(
      "23.00"
    )
    const free = chosenOptions([milk], { "g-milk": ["c-full"] })
    const saved = savedPrice("16.00")
    expect(resolvedWithOptions(saved, free)).toBe(saved)
    expect(resolvedWithOptions(saved, undefined)).toBe(saved)
  })

  it("restores held choices from the current menu and flags one that is gone", () => {
    expect(restoreHeldOptions(["c-oat", "c-shot"], [milk, extras])).toEqual({
      options: [
        { id: "c-oat", group: "Milk", name: "Oat milk", price: "3.00" },
        { id: "c-shot", group: "Extras", name: "Extra shot", price: "4.00" },
      ],
      missing: false,
    })
    expect(restoreHeldOptions(["c-oat", "c-gone"], [milk])).toEqual({
      options: [
        { id: "c-oat", group: "Milk", name: "Oat milk", price: "3.00" },
      ],
      missing: true,
    })
  })
})
