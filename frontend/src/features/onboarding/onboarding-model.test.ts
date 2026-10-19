import { describe, expect, it } from "vite-plus/test"

import {
  contactEmailError,
  hasSavedContact,
  prefilledShopName,
} from "./onboarding-model"
import { shopNameError } from "@/features/settings/settings-model"

describe("onboarding shop name", () => {
  it("uses the signup name only while the stored name is the default and measures 1 to 120 UTF-8 bytes", () => {
    expect(prefilledShopName("Khanect shop", " Al Noor ")).toBe("Al Noor")
    expect(prefilledShopName("Khanect shop", "  ")).toBe("")
    expect(prefilledShopName("Khanect shop", null)).toBe("")
    expect(prefilledShopName("Khanect shop", "Khanect shop")).toBe("")
    expect(prefilledShopName("Already named", "Al Noor")).toBe("Already named")
    // The name is 1 to 120 UTF-8 bytes after trim.
    expect(shopNameError("  ")).toBe("Shop name is required.")
    expect(shopNameError("a".repeat(120))).toBeUndefined()
    expect(shopNameError("a".repeat(121))).toBe(
      "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
    )
    expect(shopNameError("🙂".repeat(30))).toBeUndefined()
    expect(shopNameError("🙂".repeat(31))).toBe(
      "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
    )
  })

  it("accepts a blank contact email, rejects a malformed one and treats any saved contact as collected", () => {
    expect(contactEmailError("  ")).toBeNull()
    expect(contactEmailError("owner@shop.test")).toBeNull()
    expect(contactEmailError("not-an-email")).toBe(
      "Enter a valid email address or leave it blank."
    )
    // Any saved contact counts as already collected.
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
