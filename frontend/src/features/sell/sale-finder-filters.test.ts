import { describe, expect, it } from "vite-plus/test"

import { NO_TYPE, typeMatches, typeOptions } from "./sale-finder-filters"

describe("finder Type choice", () => {
  it("offers No type last when some items have none, and finds only those under it", () => {
    expect(typeOptions(["Phones", null, "Audio", ""])).toEqual([
      { value: "Audio", label: "Audio" },
      { value: "Phones", label: "Phones" },
      { value: NO_TYPE, label: "No type" },
    ])
    expect(typeOptions(["Phones"]).map((option) => option.label)).toEqual([
      "Phones",
    ])
    expect(typeMatches(null, NO_TYPE)).toBe(true)
    expect(typeMatches("", NO_TYPE)).toBe(true)
    expect(typeMatches("Phones", NO_TYPE)).toBe(false)
    expect(typeMatches("Phones", "Phones")).toBe(true)
    expect(typeMatches("Audio", "")).toBe(true)
  })
})
