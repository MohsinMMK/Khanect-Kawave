import { describe, expect, it } from "vite-plus/test"

import { composePhone, formatPhone, splitPhone } from "./phone-number"

describe("phone numbers", () => {
  it("reads a number without a code as Qatar's and keeps the longest known code it is written with", () => {
    expect(splitPhone("5566 7788")).toEqual({
      dial: "974",
      national: "5566 7788",
    })
    expect(formatPhone("55667788")).toBe("+974 5566 7788")
    expect(formatPhone(" 5566 7788 ")).toBe("+974 5566 7788")

    expect(splitPhone("+971 50 123 4567")).toEqual({
      dial: "971",
      national: "50 123 4567",
    })
    expect(splitPhone("0091-98765 43210")).toEqual({
      dial: "91",
      national: "98765 43210",
    })
    expect(splitPhone("+97455551234")).toEqual({
      dial: "974",
      national: "55551234",
    })
    expect(formatPhone("+97455551234")).toBe("+974 5555 1234")
    expect(formatPhone("+1 (415) 555-0100")).toBe("+1 (415) 555-0100")
  })

  it("leaves an unlisted code as typed and composes the saved number from code and local part", () => {
    expect(splitPhone("+999 123 4567")).toEqual({
      dial: "",
      national: "+999 123 4567",
    })
    expect(formatPhone("+999 123 4567")).toBe("+999 123 4567")

    expect(composePhone("974", " 5555 1234 ")).toBe("+974 5555 1234")
    expect(composePhone("974", "  ")).toBe("")
    expect(composePhone("974", "+44 20 7946 0000")).toBe("+44 20 7946 0000")
    expect(composePhone("", "+999 123 4567")).toBe("+999 123 4567")
  })
})
