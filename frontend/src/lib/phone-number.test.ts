import { afterEach, describe, expect, it } from "vite-plus/test"

import { setShopLocation } from "./shop-location"

import {
  composePhone,
  formatPhone,
  homeDial,
  isValidPhone,
  phoneCountries,
  phoneCountryFor,
  phoneProblem,
  splitPhone,
} from "./phone-number"

afterEach(() => setShopLocation(null))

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

  it("takes calling codes from the country list, the shop's country first", () => {
    expect(homeDial()).toBe("974")
    expect(phoneCountries()[0]?.code).toBe("QA")
    expect(phoneCountries().length).toBeGreaterThan(240)
    expect(phoneCountryFor("1")?.code).toBe("US")
    expect(splitPhone("+7 701 123 4567").dial).toBe("7")
    expect(splitPhone("+1268 555 0100").dial).toBe("1")

    setShopLocation({
      country_code: "CA",
      time_zone: "America/Toronto",
      base_currency: "CAD",
      money_scale: 2,
    })
    expect(homeDial()).toBe("1")
    expect(phoneCountries()[0]?.code).toBe("CA")
    expect(phoneCountryFor("1")?.code).toBe("CA")
    expect(splitPhone("416 555 0100")).toEqual({
      dial: "1",
      national: "416 555 0100",
    })
  })

  it("holds one rule for every mobile number: 7 to 15 digits", () => {
    expect(isValidPhone("")).toBe(true)
    expect(isValidPhone("+974 5555 1234")).toBe(true)
    expect(isValidPhone("123456")).toBe(false)
    expect(isValidPhone("+1234567890123456")).toBe(false)
    expect(isValidPhone("5555 1234 ext")).toBe(false)
    expect(phoneProblem("12")).toBe(
      "The mobile number must have 7 to 15 digits."
    )
    expect(phoneProblem("55551234")).toBeUndefined()
  })
})
