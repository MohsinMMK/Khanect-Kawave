/**
 * Item options on Sell (owner decision D3, 2 December 2026): a made-to-order
 * item's linked option groups, such as Milk or Extras. The cart line keeps
 * the chosen choices with their names and prices for display; the sale sends
 * their ids and a unit price that includes them, and the server freezes them.
 * Pure helpers: nothing here reads React state or calls the API.
 */
import { addMoney, moneyEqual, subMoney, zeroMoney } from "@/lib/money"
import type { OptionGroup, ResolvedPrice } from "@/lib/types"

/** A chosen option on a cart line: the choice and its group's name. */
export type CartLineOption = {
  id: string
  group: string
  name: string
  price: string
}

/** The groups that are on for this product, in the shop's order. */
export function productOptionGroups(
  groups: readonly OptionGroup[] | undefined,
  productId: string | undefined
): OptionGroup[] {
  if (!groups || !productId) return []
  return groups.filter(
    (group) => group.choices.length > 0 && group.product_ids.includes(productId)
  )
}

/**
 * The server's key for a set of choices: the distinct ids, sorted and joined.
 * Empty for a line without options, so it matches a plain line's key.
 */
export function optionsKey(ids: readonly string[]): string {
  return [...new Set(ids)].sort().join(",")
}

/** The cart line's option key ("" for a line without options). */
export function lineOptionsKey(line: {
  kind: string
  options?: readonly CartLineOption[]
}): string {
  return line.kind === "accessory" && line.options
    ? optionsKey(line.options.map((option) => option.id))
    : ""
}

/** What the chosen options add to one unit. */
export function optionsTotal(options: readonly CartLineOption[]): string {
  return options.reduce(
    (sum, option) => addMoney(sum, option.price),
    zeroMoney()
  )
}

/** "Oat milk, Extra shot": the choices in the order they were offered. */
export function optionsSummary(
  options: readonly CartLineOption[] | undefined
): string {
  return (options ?? []).map((option) => option.name).join(", ")
}

/** The chosen choices of every group, in the menu's order. */
export function chosenOptions(
  groups: readonly OptionGroup[],
  selected: Readonly<Record<string, readonly string[]>>
): CartLineOption[] {
  return groups.flatMap((group) =>
    group.choices
      .filter((choice) => selected[group.id]?.includes(choice.id))
      .map((choice) => ({
        id: choice.id,
        group: group.name,
        name: choice.name,
        price: choice.price,
      }))
  )
}

/** What the group still needs, or null when its choices are complete. */
export function groupNeeds(
  group: OptionGroup,
  chosen: readonly string[] | undefined
): string | null {
  const count = chosen?.length ?? 0
  if (count < group.min_choices) {
    return group.min_choices === 1
      ? `Choose ${group.name}.`
      : `Choose at least ${group.min_choices} for ${group.name}.`
  }
  if (count > group.max_choices) {
    return `Choose at most ${group.max_choices} for ${group.name}.`
  }
  return null
}

/** "Required", "Optional", "Up to 3" or "Choose 2 to 3" for a group. */
export function groupRule(group: OptionGroup): string {
  if (group.max_choices === 1) {
    return group.min_choices === 1 ? "Required" : "Optional"
  }
  if (group.min_choices === 0) return `Optional · up to ${group.max_choices}`
  if (group.min_choices === group.max_choices) {
    return `Choose ${group.max_choices}`
  }
  return `Choose ${group.min_choices} to ${group.max_choices}`
}

/** A line's price and saved price with its options added to one unit. */
export function withOptionsPrice<
  T extends { unit_price: string; price_source: ResolvedPrice },
>(
  line: T,
  options: readonly CartLineOption[]
): T & {
  options: CartLineOption[]
} {
  const extra = optionsTotal(options)
  return {
    ...line,
    options: [...options],
    unit_price: addMoney(line.unit_price, extra),
    price_source: line.price_source.price
      ? {
          ...line.price_source,
          price: addMoney(line.price_source.price, extra),
        }
      : line.price_source,
  }
}

/**
 * A line with its options swapped for others: the old options come off its
 * price and saved price and the new ones go on, so a changed price keeps
 * its change.
 */
export function withChangedOptions<
  T extends {
    unit_price: string
    price_source: ResolvedPrice
    options?: CartLineOption[]
  },
>(
  line: T,
  options: readonly CartLineOption[]
): T & {
  options: CartLineOption[]
} {
  const old = optionsTotal(line.options ?? [])
  return withOptionsPrice(
    {
      ...line,
      unit_price: subMoney(line.unit_price, old),
      price_source: line.price_source.price
        ? {
            ...line.price_source,
            price: subMoney(line.price_source.price, old),
          }
        : line.price_source,
    },
    options
  )
}

/** The saved price with the line's options added, for comparing an edit. */
export function resolvedWithOptions(
  resolved: ResolvedPrice,
  options: readonly CartLineOption[] | undefined
): ResolvedPrice {
  if (!options?.length || !resolved.price) return resolved
  const extra = optionsTotal(options)
  return moneyEqual(extra, zeroMoney())
    ? resolved
    : { ...resolved, price: addMoney(resolved.price, extra) }
}

/**
 * Held carts keep only choice ids. Restoring finds each choice in the
 * current menu; a choice that is gone leaves the line for staff to remove.
 */
export function restoreHeldOptions(
  ids: readonly string[],
  groups: readonly OptionGroup[]
): { options: CartLineOption[]; missing: boolean } {
  const options: CartLineOption[] = []
  let missing = false
  for (const id of ids) {
    const group = groups.find((candidate) =>
      candidate.choices.some((choice) => choice.id === id)
    )
    const choice = group?.choices.find((candidate) => candidate.id === id)
    if (!group || !choice) {
      missing = true
      continue
    }
    options.push({
      id,
      group: group.name,
      name: choice.name,
      price: choice.price,
    })
  }
  return { options, missing }
}

/**
 * What staff have chosen so far in an add-on panel: each group's choices,
 * how many to add, and whether they have tried to add yet (so a missing
 * required choice shows its words only after a try).
 */
export type AddonDraft = {
  selected: Readonly<Record<string, readonly string[]>>
  quantity: number
  tried: boolean
}

/** A fresh panel's draft, starting from choices already made, if any. */
export function addonDraft(
  options: readonly { id: string }[] = [],
  groups: readonly OptionGroup[] = []
): AddonDraft {
  const selected: Record<string, string[]> = {}
  for (const option of options) {
    const group = groups.find((candidate) =>
      candidate.choices.some((choice) => choice.id === option.id)
    )
    if (group) selected[group.id] = [...(selected[group.id] ?? []), option.id]
  }
  return { selected, quantity: 1, tried: false }
}

/** Whether every group has what it needs, so the choices can be added. */
export function addonsComplete(
  groups: readonly OptionGroup[],
  selected: Readonly<Record<string, readonly string[]>>
): boolean {
  return groups.every((group) => groupNeeds(group, selected[group.id]) === null)
}

/** Whether any group must be chosen before the item can be added. */
export function addonsRequired(groups: readonly OptionGroup[]): boolean {
  return groups.some((group) => group.min_choices > 0)
}
