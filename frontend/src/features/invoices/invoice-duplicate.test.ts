import { describe, expect, it } from "vite-plus/test"

import { unrecordedLineIdentity, type DocumentLineView } from "@/lib/types"
import {
  duplicateInvoiceFromDocument,
  duplicateInvoiceFromDraft,
  invoiceHasDuplicableLines,
  omittedDevicesMessage,
  plainQuantity,
} from "./invoice-duplicate"

function line(overrides: Partial<DocumentLineView>): DocumentLineView {
  return {
    line_no: 1,
    line_kind: "accessory",
    variant_id: "variant-1",
    device_id: null,
    service_id: null,
    quantity: "2.0000",
    unit_price: "10.00",
    unit_cost: null,
    line_amount: "20.00",
    memo: "",
    identity: unrecordedLineIdentity,
    ...overrides,
  }
}

describe("duplicateInvoiceFromDocument", () => {
  it("copies a pack line in its transaction unit and price and leaves devices out", () => {
    const copy = duplicateInvoiceFromDocument({
      party_id: null,
      lines: [
        line({
          quantity: "24.0000",
          unit_price: "5.00",
          identity: {
            ...unrecordedLineIdentity,
            pack_version_id: "pack-12",
            transaction_quantity: "2",
            transaction_unit_price: "60.00",
          },
        }),
        line({ line_kind: "device", device_id: "device-1", variant_id: "p" }),
        line({ line_kind: "device", device_id: "device-2", variant_id: "p" }),
      ],
      render_document: undefined,
    })
    expect(copy.omittedDevices).toBe(2)
    expect(copy.content.party_id).toBeNull()
    expect(copy.content.customer_notes).toBeNull()
    expect(copy.content.lines).toEqual([
      expect.objectContaining({
        kind: "accessory",
        variant_id: "variant-1",
        quantity: "2",
        unit_price: "60.00",
        pack_version_id: "pack-12",
      }),
    ])
  })

  it("gives every copied line a new client line id", () => {
    const copy = duplicateInvoiceFromDocument({
      party_id: "c",
      lines: [line({}), line({ line_no: 2, variant_id: "variant-2" })],
      render_document: undefined,
    })
    const ids = copy.content.lines?.map((item) => item.client_line_id)
    expect(new Set(ids).size).toBe(2)
  })
})

describe("duplicateInvoiceFromDraft", () => {
  it("keeps the customer, notes and non-device lines and clears reference, memo and discount", () => {
    const copy = duplicateInvoiceFromDraft({
      party_id: "customer-1",
      memo: "Internal",
      discount_amount: "5.00",
      manual_discount_reason: "Loyal",
      customer_reference: "PO-1",
      customer_notes: "Thanks",
      warranty_policy_id: "policy-1",
      lines: [
        { client_line_id: "a", kind: "device", device_id: "d1" },
        {
          client_line_id: "b",
          kind: "accessory",
          variant_id: "v1",
          quantity: "3",
          unit_price: "4.00",
        },
      ],
    })
    expect(copy.omittedDevices).toBe(1)
    expect(copy.content).toMatchObject({
      party_id: "customer-1",
      memo: null,
      discount_amount: "0.00",
      manual_discount_reason: null,
      customer_reference: null,
      customer_notes: "Thanks",
      warranty_policy_id: null,
    })
    expect(copy.content.lines).toEqual([
      expect.objectContaining({ kind: "accessory", quantity: "3" }),
    ])
    expect(copy.content.lines?.[0].client_line_id).not.toBe("b")
  })

  it("copies neither line discounts nor changed payment terms", () => {
    const copy = duplicateInvoiceFromDraft({
      party_id: "customer-1",
      payment_terms_days: 45,
      lines: [
        {
          client_line_id: "b",
          kind: "service",
          service_id: "s1",
          unit_price: "100.00",
          discount_percent: "10.00",
        },
        {
          client_line_id: "c",
          kind: "accessory",
          variant_id: "v1",
          quantity: "1",
          unit_price: "50.00",
          discount_amount: "5.00",
        },
      ],
    })
    expect(copy.content).not.toHaveProperty("payment_terms_days")
    expect(copy.content).not.toHaveProperty("due_on")
    for (const line of copy.content.lines ?? []) {
      expect(line).not.toHaveProperty("discount_amount")
      expect(line).not.toHaveProperty("discount_percent")
    }
  })
})

describe("duplicate helpers", () => {
  it("writes posted quantities as staff would type them", () => {
    expect(plainQuantity("1.0000")).toBe("1")
    expect(plainQuantity("2.5000")).toBe("2.5")
    expect(plainQuantity("10")).toBe("10")
    expect(plainQuantity("0.1250")).toBe("0.125")
  })

  it("needs a non-device line and words the device notice", () => {
    expect(
      invoiceHasDuplicableLines([{ line_kind: "device", device_id: "d" }])
    ).toBe(false)
    expect(
      invoiceHasDuplicableLines([{ line_kind: "service", device_id: null }])
    ).toBe(true)
    expect(omittedDevicesMessage(0)).toBeNull()
    expect(omittedDevicesMessage(1)).toBe(
      "1 device line was left out — scan the devices again"
    )
    expect(omittedDevicesMessage(3)).toBe(
      "3 device lines were left out — scan the devices again"
    )
  })
})
