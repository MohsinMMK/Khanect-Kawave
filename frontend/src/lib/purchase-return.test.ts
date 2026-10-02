import { describe, expect, it } from "vite-plus/test"

import {
  accessoryQtyExceedsRemaining,
  remainingPurchaseAccessories,
  remainingPurchaseDevices,
} from "./purchase-return"
import type { DocumentView } from "./types"
import { unrecordedLineIdentity } from "./types"

function doc(
  partial: Partial<DocumentView> & Pick<DocumentView, "id" | "lines">
): DocumentView {
  return {
    doc_type: "supplier_purchase",
    status: "posted",
    doc_number: "PO-1",
    period_id: "per1",
    party_id: "p1",
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: "2026-01-01T00:00:00Z",
    journal_id: "j1",
    tax_status: "not_configured",
    tax_applied: false,
    journal_lines: [],
    settlements: [],
    original_on_account: "0.00",
    ...partial,
  }
}

describe("remainingPurchaseAccessories", () => {
  it("carries original precision identity for return validation", () => {
    const original = doc({
      id: "po-whole",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-whole",
          device_id: null,
          service_id: null,
          quantity: "2",
          unit_price: "10.00",
          unit_cost: "8.00",
          line_amount: "20.00",
          memo: "",
          identity: {
            ...unrecordedLineIdentity,
            recorded_at_posting: true,
            stock_precision_class: "whole",
          },
        },
      ],
    })
    expect(remainingPurchaseAccessories(original, [])).toEqual([
      {
        variant_id: "v-whole",
        remaining: "2.0000",
        stock_precision_class: "whole",
      },
    ])
  })

  it("subtracts posted return qty from original accessory lines", () => {
    const original = doc({
      id: "po1",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-acc",
          device_id: null,
          service_id: null,
          quantity: "5",
          unit_price: "10.00",
          unit_cost: "8.00",
          line_amount: "50.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
      ],
    })
    const prior = doc({
      id: "pr1",
      doc_type: "purchase_return",
      originating_document_id: "po1",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-acc",
          device_id: null,
          service_id: null,
          quantity: "2.0000",
          unit_price: "10.00",
          unit_cost: "8.00",
          line_amount: "20.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
      ],
    })
    expect(remainingPurchaseAccessories(original, [prior])).toEqual([
      { variant_id: "v-acc", remaining: "3.0000" },
    ])
    expect(accessoryQtyExceedsRemaining("3.0001", "3.0000")).toBe(true)
    expect(accessoryQtyExceedsRemaining("3.0000", "3.0000")).toBe(false)
  })

  it("keeps original remaining available devices and drops prior returns", () => {
    const original = doc({
      id: "po1",
      lines: [
        {
          line_no: 1,
          line_kind: "device",
          variant_id: "v-phone",
          device_id: "dev1",
          service_id: null,
          quantity: "1",
          unit_price: "1000.00",
          unit_cost: "1000.00",
          line_amount: "1000.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
        {
          line_no: 2,
          line_kind: "device",
          variant_id: "v-phone",
          device_id: "dev2",
          service_id: null,
          quantity: "1",
          unit_price: "1000.00",
          unit_cost: "1000.00",
          line_amount: "1000.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
        {
          line_no: 3,
          line_kind: "device",
          variant_id: "v-phone",
          device_id: "dev-sold",
          service_id: null,
          quantity: "1",
          unit_price: "1000.00",
          unit_cost: "1000.00",
          line_amount: "1000.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
      ],
    })
    const prior = doc({
      id: "pr1",
      doc_type: "purchase_return",
      originating_document_id: "po1",
      lines: [
        {
          line_no: 1,
          line_kind: "device",
          variant_id: "v-phone",
          device_id: "dev1",
          service_id: null,
          quantity: "1",
          unit_price: "1000.00",
          unit_cost: "1000.00",
          line_amount: "1000.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
      ],
    })
    expect(
      remainingPurchaseDevices(original, [prior], ["dev1", "dev2"])
    ).toEqual([{ device_id: "dev2" }])
  })
})
