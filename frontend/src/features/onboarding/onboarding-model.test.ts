import { describe, expect, it } from "vite-plus/test"

import {
  COUNTRY_OPTIONS,
  contactEmailError,
  countryError,
  currencyForCountry,
  currencyName,
  hasSavedContact,
  prefilledShopName,
  SETUP_COUNTRY_OPTIONS,
  shopNameError,
} from "./onboarding-model"

describe("onboarding shop name", () => {
  it("uses the signup name only while the stored name is still the default", () => {
    expect(prefilledShopName("Khanect shop", " Al Noor ")).toBe("Al Noor")
    expect(prefilledShopName("Khanect shop", "  ")).toBe("")
    expect(prefilledShopName("Khanect shop", null)).toBe("")
    expect(prefilledShopName("Khanect shop", "Khanect shop")).toBe("")
    expect(prefilledShopName("Already named", "Al Noor")).toBe("Already named")
  })

  it("picks the currency from the location and allows only Qatar today", () => {
    expect(COUNTRY_OPTIONS[0]).toEqual({ value: "QA", label: "Qatar" })
    expect(currencyForCountry("QA")).toBe("QAR")
    expect(currencyForCountry("IN")).toBe("INR")
    expect(currencyName("QAR")).toBe("Qatari Riyal (QAR)")
    expect(countryError("QA")).toBeNull()
    expect(countryError("IN")).toMatch(/only available to shops in Qatar/)
  })

  it("offers only Qatar during setup", () => {
    expect(SETUP_COUNTRY_OPTIONS).toEqual([{ value: "QA", label: "Qatar" }])
  })

  it("measures 1 to 120 UTF-8 bytes after trim", () => {
    expect(shopNameError("  ")).toBe("Shop name is required.")
    expect(shopNameError("a".repeat(120))).toBeNull()
    expect(shopNameError("a".repeat(121))).toBe(
      "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
    )
    expect(shopNameError("🙂".repeat(30))).toBeNull()
    expect(shopNameError("🙂".repeat(31))).toBe(
      "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
    )
  })

  it("accepts a blank contact email and rejects a malformed one", () => {
    expect(contactEmailError("  ")).toBeNull()
    expect(contactEmailError("owner@shop.test")).toBeNull()
    expect(contactEmailError("not-an-email")).toBe(
      "Enter a valid email address or leave it blank."
    )
  })

  it("treats any saved contact as already collected", () => {
    expect(
      hasSavedContact({
        business_address: null,
        business_phone: "  ",
        business_email: null,
      })
    ).toBe(false)
    expect(
      hasSavedContact({
        business_address: null,
        business_phone: "555",
        business_email: null,
      })
    ).toBe(true)
  })
})
