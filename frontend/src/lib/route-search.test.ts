import { describe, expect, it } from "vite-plus/test"
import { optionalSearchPage, optionalSearchText } from "./route-search"

describe("optionalSearchText", () => {
  it("keeps text, reads a number typed in the address as its digits and drops blanks", () => {
    expect(optionalSearchText("0123")).toBe("0123")
    expect(optionalSearchText(356789012345678)).toBe("356789012345678")
    expect(optionalSearchText("  ")).toBeUndefined()
    expect(optionalSearchText(Number.NaN)).toBeUndefined()
    expect(optionalSearchText(true)).toBeUndefined()
  })
})

describe("optionalSearchPage", () => {
  it("keeps a page from 2 up, reads digits typed in the address and leaves page 1 and bad values out of the URL", () => {
    expect(optionalSearchPage(3)).toBe(3)
    expect(optionalSearchPage("4")).toBe(4)
    expect(optionalSearchPage(1)).toBeUndefined()
    expect(optionalSearchPage("0")).toBeUndefined()
    expect(optionalSearchPage(2.5)).toBeUndefined()
    expect(optionalSearchPage("two")).toBeUndefined()
    expect(optionalSearchPage(undefined)).toBeUndefined()
  })

  it("drops pages beyond a sane cap and numbers that are not safe integers", () => {
    expect(optionalSearchPage(1_000_000)).toBe(1_000_000)
    expect(optionalSearchPage("1000000")).toBe(1_000_000)
    expect(optionalSearchPage(1_000_001)).toBeUndefined()
    expect(optionalSearchPage("1e21")).toBeUndefined()
    expect(optionalSearchPage(1e21)).toBeUndefined()
    expect(optionalSearchPage(Number.MAX_SAFE_INTEGER + 1)).toBeUndefined()
    expect(optionalSearchPage(Number.POSITIVE_INFINITY)).toBeUndefined()
  })
})
