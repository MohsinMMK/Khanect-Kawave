import { describe, expect, it } from "vite-plus/test"

import { isCancelledDocument, isReversibleDocType } from "./document-status"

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

describe("isReversibleDocType", () => {
  it("offers Undo only on the types the server can cancel", () => {
    for (const docType of [
      "sale",
      "supplier_purchase",
      "customer_purchase",
      "accountant_journal",
      "customer_receipt",
    ])
      expect(isReversibleDocType(docType)).toBe(true)
    for (const docType of [
      "sale_return",
      "purchase_return",
      "sale_credit_note",
      "card_settlement",
      "reversal",
      "warranty_claim",
    ])
      expect(isReversibleDocType(docType)).toBe(false)
    expect(isReversibleDocType(undefined)).toBe(false)
  })
})
