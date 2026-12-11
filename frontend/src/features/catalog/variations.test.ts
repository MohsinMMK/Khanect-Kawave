import { describe, expect, it } from "vite-plus/test"

import { addValues, combinations, splitValues } from "./variations"

describe("variations", () => {
  it("makes one item for every mix, in the order typed", () => {
    const mixes = combinations([
      { id: "a", name: "Size", values: ["S", "M"] },
      { id: "b", name: "Edition", values: [] },
      { id: "c", name: "Color", values: ["White", "Blue"] },
    ])
    expect(mixes.map((mix) => mix.name)).toEqual([
      "S · White",
      "S · Blue",
      "M · White",
      "M · Blue",
    ])
    expect(mixes[0].values).toEqual([
      { name: "Size", value: "S" },
      { name: "Color", value: "White" },
    ])
    expect(combinations([{ id: "a", name: "Size", values: [] }])).toEqual([])
  })

  it("splits pasted words and drops repeats in another case", () => {
    expect(addValues(["S"], splitValues("s, M، L,"))).toEqual(["S", "M", "L"])
  })
})
