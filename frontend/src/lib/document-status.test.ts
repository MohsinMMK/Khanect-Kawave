import { describe, expect, it } from "vite-plus/test"

import { isCancelledDocument } from "./document-status"

describe("isCancelledDocument", () => {
  it("reads the server's cancelled flag as well as a reversed status", () => {
    // A cancel keeps the original `posted` and sets `reversed`.
    expect(isCancelledDocument({ status: "posted", reversed: true })).toBe(true)
    expect(isCancelledDocument({ status: "reversed" })).toBe(true)
    expect(isCancelledDocument({ status: "posted", reversed: false })).toBe(
      false
    )
    expect(isCancelledDocument({ status: "posted" })).toBe(false)
    expect(isCancelledDocument(null)).toBe(false)
    expect(isCancelledDocument(undefined)).toBe(false)
  })
})
