import { describe, expect, it } from "vite-plus/test"

import type { OptionGroup } from "@/lib/types"

import {
  blankChoice,
  optionGroupDraft,
  optionGroupProblems,
  optionGroupUnchanged,
  optionGroupWrite,
  type OptionGroupDraft,
} from "./catalog-option-form"

const MILK: OptionGroup = {
  id: "g1",
  name: "Milk",
  min_choices: 1,
  max_choices: 1,
  choices: [
    { id: "c1", name: "Whole", price: "0.00" },
    { id: "c2", name: "Oat", price: "2.00" },
  ],
  product_ids: ["p1"],
}

function draft(patch: Partial<OptionGroupDraft> = {}): OptionGroupDraft {
  return { ...optionGroupDraft(MILK), ...patch }
}

describe("option-group form", () => {
  it("starts a new group as required, pick one, with one blank choice", () => {
    const fresh = optionGroupDraft()
    expect(fresh).toMatchObject({ name: "", least: "1", most: "1" })
    expect(fresh.choices).toHaveLength(1)
    expect(optionGroupProblems(fresh)).toMatchObject({
      name: "Enter the group name.",
      choices: "Add at least one choice.",
    })
  })

  it("has no problems for a saved group", () => {
    expect(optionGroupProblems(draft())).toEqual({})
  })

  it("keeps saved choice ids and drops blank rows", () => {
    const next = draft({
      choices: [
        ...draft().choices,
        blankChoice(),
        { ...blankChoice(), name: " Soy ", price: "" },
      ],
    })
    const write = optionGroupWrite(next)
    expect(write.choices).toEqual([
      { id: "c1", name: "Whole", price: "0.00" },
      { id: "c2", name: "Oat", price: "2.00" },
      { name: "Soy", price: "0.00" },
    ])
    expect(write).toMatchObject({
      name: "Milk",
      min_choices: 1,
      max_choices: 1,
      product_ids: ["p1"],
    })
  })

  it("refuses a negative price, a duplicate choice and a nameless one", () => {
    const [whole, oat] = draft().choices
    expect(
      optionGroupProblems(draft({ choices: [whole, { ...oat, price: "-1" }] }))
        .choices
    ).toBe("Enter a price of zero or more for Oat.")
    expect(
      optionGroupProblems(
        draft({ choices: [whole, { ...oat, name: "whole" }] })
      ).choices
    ).toBe("Two choices are named whole.")
    expect(
      optionGroupProblems(draft({ choices: [whole, { ...oat, name: "" }] }))
        .choices
    ).toBe("Give each choice a name.")
  })

  it("sends a choice's ingredient and quantity only when one is chosen", () => {
    const [whole, oat] = draft().choices
    const write = optionGroupWrite(
      draft({
        choices: [
          whole,
          { ...oat, ingredientId: "beans", ingredientQuantity: " 0.018 " },
        ],
      })
    )
    expect(write.choices).toEqual([
      { id: "c1", name: "Whole", price: "0.00" },
      {
        id: "c2",
        name: "Oat",
        price: "2.00",
        ingredient_variant_id: "beans",
        ingredient_quantity: "0.018",
      },
    ])
  })

  it("reads a saved choice's ingredient back into the form", () => {
    const saved = optionGroupDraft({
      ...MILK,
      choices: [
        {
          id: "c1",
          name: "Extra shot",
          price: "3.00",
          ingredient_variant_id: "beans",
          ingredient_quantity: "0.0180",
        },
      ],
    })
    expect(saved.choices[0]).toMatchObject({
      ingredientId: "beans",
      ingredientQuantity: "0.018",
    })
    expect(
      optionGroupUnchanged(
        {
          ...saved,
          choices: [{ ...saved.choices[0], ingredientQuantity: "0.02" }],
        },
        saved
      )
    ).toBe(false)
  })

  it("checks a choice's ingredient quantity", () => {
    const [whole, oat] = draft().choices
    expect(
      optionGroupProblems(
        draft({
          choices: [whole, { ...oat, ingredientId: "beans" }],
        })
      ).choices
    ).toBe("Oat: Enter how much one unit uses.")
    expect(
      optionGroupProblems(
        draft({
          choices: [
            whole,
            { ...oat, ingredientId: "beans", ingredientQuantity: "0" },
          ],
        })
      ).choices
    ).toBe("Oat: Enter a quantity above zero.")
    expect(
      optionGroupProblems(
        draft({ choices: [whole, { ...oat, ingredientQuantity: "1" }] })
      ).choices
    ).toBe("Choose the ingredient Oat uses, or clear its quantity.")
  })

  it("keeps a choice row that only has an ingredient, so it asks for a name", () => {
    const [whole] = draft().choices
    const ingredientOnly = {
      ...blankChoice(),
      ingredientId: "beans",
      ingredientQuantity: "1",
    }
    expect(
      optionGroupProblems(draft({ choices: [whole, ingredientOnly] })).choices
    ).toBe("Give each choice a name.")
  })

  it("checks the rule against itself and the choices", () => {
    expect(optionGroupProblems(draft({ least: "x" })).rule).toBe(
      "Enter whole numbers from 0 to 20."
    )
    expect(optionGroupProblems(draft({ least: "0", most: "0" })).rule).toBe(
      "At most is 1 or more."
    )
    expect(optionGroupProblems(draft({ least: "2", most: "1" })).rule).toBe(
      "At least cannot be more than at most."
    )
    expect(optionGroupProblems(draft({ least: "3", most: "3" })).rule).toBe(
      "At least cannot be more than the choices."
    )
    expect(optionGroupProblems(draft({ least: "0", most: "2" }))).toEqual({})
  })

  it("sees an untouched or re-ordered-products group as unchanged", () => {
    const saved = draft()
    expect(optionGroupUnchanged(draft({ name: " Milk " }), saved)).toBe(true)
    expect(optionGroupUnchanged(draft({ name: "Milks" }), saved)).toBe(false)
    expect(
      optionGroupUnchanged(
        draft({ choices: [...saved.choices, blankChoice()] }),
        saved
      )
    ).toBe(true)
  })
})
