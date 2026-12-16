import { describe, expect, it } from "vite-plus/test"

import { getComposerText, type ComposerValue } from "./composer-document"
import { mergeComposition } from "./composer-merge"

const text = (value: string): ComposerValue =>
  value ? [{ type: "text", text: value }] : []
function merge(before: string, composed: string, outside: string) {
  const { value, caret } = mergeComposition(
    text(before),
    text(composed),
    text(outside)
  )
  return [getComposerText(value), caret]
}

describe("composed words in a box that changed meanwhile", () => {
  it("keeps them once the words before them are gone", () => {
    expect(merge("Who owes us?", "Who owes us?مرحبا", "")).toEqual(["مرحبا", 5])
    expect(merge("Hello and ", "Hello and مر", "and ")).toEqual(["and مر", 6])
  })

  it("keeps them before words that were added after them", () => {
    expect(merge("Hello", "Hello你", "Hello and more")).toEqual([
      "Hello你 and more",
      6,
    ])
  })

  it("takes the outside words when nothing was composed", () => {
    expect(merge("Hello", "Hello", "")).toEqual(["", 0])
  })

  it("keeps a mention whole", () => {
    const sara = {
      type: "mention",
      id: "1",
      label: "Sara",
      trigger: "@",
    } as const
    const { value } = mergeComposition(
      [...text("Hi "), sara, ...text(" ")],
      [...text("Hi "), sara, ...text(" 你")],
      [sara, ...text(" ")]
    )
    expect(value[0]).toEqual(sara)
    expect(getComposerText(value)).toBe("@Sara 你")
  })
})
