/**
 * What a product's items differ by (Size, Color, Storage…): the words staff
 * type and the items every mix of them makes.
 */

export const MAX_VARIATIONS = 3
/** One save adds at most this many items. */
export const MAX_ITEMS = 100

export type Variation = { id: string; name: string; values: string[] }

export function newVariation(name = ""): Variation {
  return { id: crypto.randomUUID(), name, values: [] }
}

/** Typed or pasted words as values: "S, M، L" → S, M, L. */
export function splitValues(text: string): string[] {
  return text
    .split(/[,،;\n]/)
    .map((value) => value.trim().slice(0, 60))
    .filter(Boolean)
}

/** Adds values, leaving out any already there in another case. */
export function addValues(values: string[], added: string[]): string[] {
  const seen = new Set(values.map((value) => value.toLocaleLowerCase()))
  const next = [...values]
  for (const value of added) {
    const key = value.toLocaleLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    next.push(value)
  }
  return next
}

export type Combination = {
  /** The same mix keeps its key, so its typed price and code stay with it. */
  key: string
  values: { name: string; value: string }[]
  /** The item's name: "M · White". */
  name: string
}

/** Every mix of the values, the first variation changing slowest. */
export function combinations(variations: readonly Variation[]): Combination[] {
  const used = variations.filter((variation) => variation.values.length > 0)
  if (used.length === 0) return []
  return used
    .reduce<Combination["values"][]>(
      (mixes, variation) =>
        mixes.flatMap((mix) =>
          variation.values.map((value) => [
            ...mix,
            { name: variation.name.trim(), value },
          ])
        ),
      [[]]
    )
    .map((values) => ({
      key: values.map(({ value }) => value.toLocaleLowerCase()).join("\u0000"),
      values,
      name: values.map(({ value }) => value).join(" · "),
    }))
}

const SUGGESTED: Record<string, readonly string[]> = {
  size: ["XS", "S", "M", "L", "XL", "XXL"],
  color: ["Black", "White", "Grey", "Blue", "Red", "Green", "Beige"],
  storage: ["64 GB", "128 GB", "256 GB", "512 GB", "1 TB"],
}

/** Values people usually mean by a variation's name. */
export function suggestedValues(name: string): readonly string[] {
  const key = name.trim().toLocaleLowerCase()
  return SUGGESTED[key === "colour" ? "color" : key] ?? []
}
