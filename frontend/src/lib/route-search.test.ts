import { describe, expect, it } from "vite-plus/test"
import { optionalSearchText } from "./route-search"

describe("optionalSearchText", () => {
  it("keeps text, reads a number typed in the address as its digits and drops blanks", () => {
    expect(optionalSearchText("0123")).toBe("0123")
    expect(optionalSearchText(356789012345678)).toBe("356789012345678")
    expect(optionalSearchText("  ")).toBeUndefined()
    expect(optionalSearchText(Number.NaN)).toBeUndefined()
    expect(optionalSearchText(true)).toBeUndefined()
  })
})
