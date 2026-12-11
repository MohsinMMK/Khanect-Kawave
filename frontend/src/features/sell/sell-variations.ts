import type { SellVariant } from "@/lib/types"

import { stockNote, type SellProduct } from "./sell-catalog"

/**
 * What a product's items differ by on Sell (Size, Color, Storage…): one
 * picker each on the card, and one filter each over the section. Items made
 * before variations keep their words in the name and their single picker.
 */

const key = (text: string) => text.trim().toLocaleLowerCase()

/** Clothes sizes in the order people read them. */
const SIZE_ORDER = ["xxxs", "xxs", "xs", "s", "m", "l", "xl", "xxl", "xxxl"]

function bySize(left: string, right: string): number {
  const a = SIZE_ORDER.indexOf(key(left))
  const b = SIZE_ORDER.indexOf(key(right))
  if (a >= 0 && b >= 0) return a - b
  if (a >= 0 || b >= 0) return a >= 0 ? -1 : 1
  return left.localeCompare(right, undefined, { numeric: true })
}

/** Values in reading order, one of each whatever their case. */
function inOrder(values: readonly string[]): string[] {
  const found = new Map<string, string>()
  for (const value of values)
    if (!found.has(key(value))) found.set(key(value), value)
  return [...found.values()].sort(bySize)
}

export type VariationPicker = {
  name: string
  /** Each value, with the item choosing it brings up. */
  options: { value: string; itemId: string }[]
  /** The chosen item's value. */
  value: string
}

const canSell = (item: SellVariant) =>
  !item.sold_out && stockNote(item)?.tone !== "destructive"

/** How well an item answers "this value, the rest as chosen". */
function closeness(item: SellVariant, chosen: SellVariant, changed: number) {
  const values = chosen.variation_values ?? []
  const kept = values.filter(
    (value, index) =>
      index !== changed &&
      key(item.variation_values?.[index] ?? "") === key(value)
  ).length
  return kept * 2 + (canSell(item) ? 1 : 0)
}

/**
 * The card's pickers, one per variation with a choice to make, or null when
 * the product's items do not all have variations. Choosing a value keeps
 * the other choices; when no item has that mix, the nearest one shows.
 */
export function variationPickers(
  product: SellProduct,
  chosen: SellVariant
): VariationPicker[] | null {
  const names = chosen.variation_names ?? []
  if (
    !names.length ||
    product.sizes.some(
      (item) => (item.variation_values ?? []).length !== names.length
    )
  )
    return null
  return names.flatMap((name, index) => {
    const valueOf = (item: SellVariant) => item.variation_values?.[index] ?? ""
    const values = inOrder(product.sizes.map(valueOf))
    if (values.length < 2) return []
    const options = values.map((value) => {
      let best: SellVariant | undefined
      for (const item of product.sizes) {
        if (key(valueOf(item)) !== key(value)) continue
        if (
          !best ||
          closeness(item, chosen, index) > closeness(best, chosen, index)
        )
          best = item
      }
      return { value, itemId: best?.id ?? chosen.id }
    })
    const current =
      values.find((value) => key(value) === key(valueOf(chosen))) ?? values[0]
    return [{ name, options, value: current }]
  })
}

/** The narrowest a picker may be beside another. */
const PICKER_MIN = 96
const PICKER_GAP = 8

/** Whether a card this wide puts its pickers side by side or stacks them. */
export function pickersFit(count: number, width: number): boolean {
  return count < 2 || width >= count * PICKER_MIN + (count - 1) * PICKER_GAP
}

/** One picker's room when `count` share a line. */
export function pickerShare(count: number, width: number): number {
  return Math.floor((width - (count - 1) * PICKER_GAP) / count)
}

/** The section's variations with the values its items have, for Filter. */
export function catalogVariations(
  items: readonly SellVariant[]
): { key: string; name: string; values: string[] }[] {
  const found = new Map<string, { name: string; values: string[] }>()
  for (const item of items)
    (item.variation_names ?? []).forEach((name, index) => {
      const value = item.variation_values?.[index]
      if (!value) return
      const entry = found.get(key(name))
      if (entry) entry.values.push(value)
      else found.set(key(name), { name, values: [value] })
    })
  return [...found]
    .map(([id, { name, values }]) => ({
      key: id,
      name,
      values: inOrder(values),
    }))
    .filter(({ values }) => values.length > 1)
}
