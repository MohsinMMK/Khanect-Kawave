/**
 * The option-group form's draft and checks (owner decision D3), kept apart
 * from the sheet so they can be tested. The checks follow the server's
 * (`backend/src/domain/item_options.rs`): a name of 1 to 60 characters, 1 to
 * 40 choices with their own names and a price of zero or more, and a rule
 * of 0 to 20 choices with the least no more than the most or the choices.
 * A choice may use one counted ingredient (0124) with its quantity.
 */
import { displayQuantity, parseStaffMoney, zeroMoney } from "@/lib/money"
import type { OptionGroup, OptionGroupWrite } from "@/lib/types"

import { ingredientQuantityProblem } from "./ingredients"

const NAME_MAX = 60
const CHOICES_MAX = 40
const RULE_MAX = 20

export type OptionChoiceDraft = {
  /** A stable key for the row, even before it is saved. */
  key: string
  /** The saved choice's id; kept so a sale that froze it still matches. */
  id?: string
  name: string
  price: string
  /** The counted item one unit of this choice uses, or "". */
  ingredientId: string
  /** How much of the ingredient's stock unit; blank without one. */
  ingredientQuantity: string
}

export type OptionGroupDraft = {
  name: string
  least: string
  most: string
  choices: OptionChoiceDraft[]
  productIds: string[]
}

export type OptionGroupProblems = Partial<
  Record<"name" | "rule" | "choices", string>
>

let nextKey = 0
export function newChoiceKey() {
  nextKey += 1
  return `new-${nextKey}`
}

/** A blank choice row. */
export function blankChoice(): OptionChoiceDraft {
  return {
    key: newChoiceKey(),
    name: "",
    price: "",
    ingredientId: "",
    ingredientQuantity: "",
  }
}

/** The form for a saved group, or a new one: Required, pick one. */
export function optionGroupDraft(group?: OptionGroup): OptionGroupDraft {
  if (!group) {
    return {
      name: "",
      least: "1",
      most: "1",
      choices: [blankChoice()],
      productIds: [],
    }
  }
  return {
    name: group.name,
    least: String(group.min_choices),
    most: String(group.max_choices),
    choices: group.choices.map((choice) => ({
      key: choice.id,
      id: choice.id,
      name: choice.name,
      price: choice.price,
      ingredientId: choice.ingredient_variant_id ?? "",
      ingredientQuantity: choice.ingredient_quantity
        ? displayQuantity(choice.ingredient_quantity)
        : "",
    })),
    productIds: [...group.product_ids],
  }
}

/** Rows with no name, price, ingredient or quantity are left out. */
function filledChoices(draft: OptionGroupDraft) {
  return draft.choices.filter(
    (choice) =>
      choice.name.trim() !== "" ||
      choice.price.trim() !== "" ||
      choice.ingredientId !== "" ||
      choice.ingredientQuantity.trim() !== ""
  )
}

function wholeNumber(value: string): number | null {
  return /^\d+$/.test(value.trim()) ? Number(value.trim()) : null
}

/** What stops the draft from saving, by field; empty when it can save. */
export function optionGroupProblems(
  draft: OptionGroupDraft
): OptionGroupProblems {
  const problems: OptionGroupProblems = {}
  const name = draft.name.trim()
  if (!name) problems.name = "Enter the group name."
  else if (name.length > NAME_MAX) {
    problems.name = `Use up to ${NAME_MAX} characters.`
  }

  const choices = filledChoices(draft)
  const seen = new Set<string>()
  if (choices.length === 0) problems.choices = "Add at least one choice."
  else if (choices.length > CHOICES_MAX) {
    problems.choices = `A group has up to ${CHOICES_MAX} choices.`
  } else {
    for (const choice of choices) {
      const choiceName = choice.name.trim()
      if (!choiceName) {
        problems.choices = "Give each choice a name."
        break
      }
      if (choiceName.length > NAME_MAX) {
        problems.choices = `Use up to ${NAME_MAX} characters for ${choiceName}.`
        break
      }
      const folded = choiceName.toLocaleLowerCase()
      if (seen.has(folded)) {
        problems.choices = `Two choices are named ${choiceName}.`
        break
      }
      seen.add(folded)
      const price = choice.price.trim() ? parseStaffMoney(choice.price) : "0"
      if (price === null || price.startsWith("-")) {
        problems.choices = `Enter a price of zero or more for ${choiceName}.`
        break
      }
      if (choice.ingredientId) {
        const quantityProblem = ingredientQuantityProblem(
          choice.ingredientQuantity
        )
        if (quantityProblem) {
          problems.choices = `${choiceName}: ${quantityProblem}`
          break
        }
      } else if (choice.ingredientQuantity.trim()) {
        problems.choices = `Choose the ingredient ${choiceName} uses, or clear its quantity.`
        break
      }
    }
  }

  const least = wholeNumber(draft.least)
  const most = wholeNumber(draft.most)
  if (least === null || most === null || least > RULE_MAX || most > RULE_MAX) {
    problems.rule = `Enter whole numbers from 0 to ${RULE_MAX}.`
  } else if (most < 1) {
    problems.rule = "At most is 1 or more."
  } else if (least > most) {
    problems.rule = "At least cannot be more than at most."
  } else if (choices.length > 0 && least > choices.length) {
    problems.rule = "At least cannot be more than the choices."
  }
  return problems
}

/** The body the server takes; call only when there are no problems. */
export function optionGroupWrite(draft: OptionGroupDraft): OptionGroupWrite {
  return {
    name: draft.name.trim(),
    min_choices: Number(draft.least.trim()),
    max_choices: Number(draft.most.trim()),
    choices: filledChoices(draft).map((choice) => ({
      ...(choice.id ? { id: choice.id } : {}),
      name: choice.name.trim(),
      price: choice.price.trim()
        ? (parseStaffMoney(choice.price) ?? zeroMoney())
        : zeroMoney(),
      ...(choice.ingredientId
        ? {
            ingredient_variant_id: choice.ingredientId,
            ingredient_quantity: choice.ingredientQuantity.trim(),
          }
        : {}),
    })),
    product_ids: [...draft.productIds],
  }
}

/** True when the draft would save the same group again. */
export function optionGroupUnchanged(
  draft: OptionGroupDraft,
  saved: OptionGroupDraft
): boolean {
  return JSON.stringify(comparable(draft)) === JSON.stringify(comparable(saved))
}

function comparable(draft: OptionGroupDraft) {
  return {
    name: draft.name.trim(),
    least: draft.least.trim(),
    most: draft.most.trim(),
    choices: filledChoices(draft).map((choice) => [
      choice.id ?? "",
      choice.name.trim(),
      choice.price.trim(),
      choice.ingredientId,
      choice.ingredientId ? choice.ingredientQuantity.trim() : "",
    ]),
    products: [...draft.productIds].sort(),
  }
}
