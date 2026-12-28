import { describe, expect, it } from "vite-plus/test"
import { stringifySearchWith } from "@tanstack/react-router"

import {
  optionalSearchList,
  optionalSearchPage,
  optionalSearchText,
  searchList,
  searchListValue,
} from "./route-search"
import { parseRouteSearch } from "./route-search-parse"

describe("parseRouteSearch", () => {
  it("keeps text that JSON would change and reads other values as JSON", () => {
    expect(
      parseRouteSearch(
        "?q=356789012345678901&page=3&small=356789012345678&neg=-90071992547409931&flag=true&name=Galaxy&lead=0123&big=1e21&state=1234e567&spaced=%7B%22a%22%3A%201%7D&list=%5B1%5D"
      )
    ).toEqual({
      q: "356789012345678901",
      page: 3,
      small: 356789012345678,
      neg: "-90071992547409931",
      flag: true,
      name: "Galaxy",
      lead: "0123",
      big: "1e21",
      state: "1234e567",
      spaced: '{"a": 1}',
      list: [1],
    })
  })

  it("round-trips a long digit string written by the router", () => {
    const stringify = stringifySearchWith(JSON.stringify, JSON.parse)
    const written = stringify({ q: "356789012345678901" })
    expect(parseRouteSearch(written)).toEqual({ q: "356789012345678901" })
  })
})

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

describe("comma-list filters", () => {
  const STATES = ["open", "overdue", "paid"] as const

  it("keeps known values in the listed order and leaves none out of the URL", () => {
    expect(optionalSearchList("paid, nope,open", STATES)).toBe("open,paid")
    expect(optionalSearchList("nope", STATES)).toBeUndefined()
    expect(optionalSearchList(3, STATES)).toBeUndefined()
    expect(searchList("paid,overdue", STATES)).toEqual(["overdue", "paid"])
    expect(searchList(undefined, STATES)).toEqual([])
    expect(searchListValue(["paid", "open"], STATES)).toBe("open,paid")
    expect(searchListValue([], STATES)).toBeUndefined()
  })
})
