import { describe, expect, it } from "vite-plus/test"

import {
  qtyExceedsRemaining,
  remainingSaleAccessories,
  remainingSaleDevices,
  remainingSaleServices,
} from "./sale-return"
import type { DocumentView } from "./types"
import { unrecordedLineIdentity } from "./types"

function doc(
  partial: Partial<DocumentView> & Pick<DocumentView, "id" | "lines">
): DocumentView {
  return {
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-1",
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

describe("remainingSaleLines", () => {
  it("carries original precision identity for return validation", () => {
    const original = doc({
      id: "si-whole",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-whole",
          device_id: null,
          service_id: null,
          quantity: "2",
          unit_price: "10.00",
          unit_cost: "5.00",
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
    expect(remainingSaleAccessories(original, [])).toEqual([
      {
        kind: "accessory",
        variant_id: "v-whole",
        remaining: "2.0000",
        stock_precision_class: "whole",
      },
    ])
  })

  it("keeps original devices/services/accessories minus posted returns", () => {
    const original = doc({
      id: "si1",
      lines: [
        {
          line_no: 1,
          line_kind: "device",
          variant_id: "v-phone",
          device_id: "dev1",
          service_id: null,
          quantity: "1",
          unit_price: "1500.00",
          unit_cost: "1000.00",
          line_amount: "1500.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
        {
          line_no: 2,
          line_kind: "accessory",
          variant_id: "v-acc",
          device_id: null,
          service_id: null,
          quantity: "2",
          unit_price: "10.00",
          unit_cost: "5.00",
          line_amount: "20.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
        {
          line_no: 3,
          line_kind: "service",
          variant_id: null,
          device_id: null,
          service_id: "svc1",
          quantity: "1",
          unit_price: "50.00",
          unit_cost: null,
          line_amount: "50.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
      ],
    })
    const prior = doc({
      id: "sr1",
      doc_type: "sale_return",
      originating_document_id: "si1",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-acc",
          device_id: null,
          service_id: null,
          quantity: "1.0000",
          unit_price: "10.00",
          unit_cost: "5.00",
          line_amount: "10.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
      ],
    })
    expect(remainingSaleDevices(original, [prior])).toEqual([
      { kind: "device", device_id: "dev1" },
    ])
    expect(remainingSaleAccessories(original, [prior])).toEqual([
      { kind: "accessory", variant_id: "v-acc", remaining: "1.0000" },
    ])
    expect(remainingSaleServices(original, [prior])).toEqual([
      { kind: "service", service_id: "svc1", remaining: "1.0000" },
    ])
    expect(qtyExceedsRemaining("1.0001", "1.0000")).toBe(true)
  })

  it("keeps partial service remaining after a prior return", () => {
    const original = doc({
      id: "si1",
      lines: [
        {
          line_no: 1,
          line_kind: "service",
          variant_id: null,
          device_id: null,
          service_id: "svc1",
          quantity: "1",
          unit_price: "50.00",
          unit_cost: null,
          line_amount: "50.00",
          memo: "",
          identity: unrecordedLineIdentity,
        },
      ],
    })
    const prior = doc({
      id: "sr1",
      doc_type: "sale_return",
      originating_document_id: "si1",
      lines: [
        {
          line_no: 1,
          line_kind: "service",
          variant_id: null,
          device_id: null,
          service_id: "svc1",
          quantity: "0.2500",
          unit_price: "50.00",
          unit_cost: null,
          line_amount: "12.50",
          memo: "",
          identity: unrecordedLineIdentity,
        },
      ],
    })
    expect(remainingSaleServices(original, [prior])).toEqual([
      { kind: "service", service_id: "svc1", remaining: "0.7500" },
    ])
  })
})
