import { describe, expect, it } from "vite-plus/test"

import { invoiceTotals } from "./invoice-totals"
import { unrecordedLineIdentity, type DocumentView } from "@/lib/types"

const invoice: DocumentView = {
  id: "sale",
  doc_type: "sale",
  status: "posted",
  doc_number: "SI-1",
  period_id: "period",
  party_id: null,
  originating_document_id: null,
  linked_document_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: "2026-09-12T09:42:00Z",
  journal_id: "journal",
  tax_status: "not_configured",
  tax_applied: false,
  original_on_account: "0.00",
  journal_lines: [],
  settlements: [],
  lines: [
    {
      line_no: 1,
      line_kind: "accessory",
      variant_id: "case",
      device_id: null,
      service_id: null,
      quantity: "2",
      unit_price: "50.00",
      unit_cost: null,
      line_amount: "100.00",
      memo: "",
      identity: unrecordedLineIdentity,
    },
  ],
}

describe("posted invoice totals", () => {
  it("subtracts the posted discount without using tender and uses recorded refunds and signed original credit for discounted returns", () => {
    const discounted = {
      ...invoice,
      original_on_account: "90.00",
      lines: [
        ...invoice.lines,
        {
          ...invoice.lines[0],
          line_no: 2,
          line_kind: "account",
          line_amount: "10.00",
          memo: "discount",
        },
      ],
    }
    expect(invoiceTotals(discounted)).toEqual({
      subtotal: "100.00",
      discount: "10.00",
      total: "90.00",
    })

    const returned = {
      ...invoice,
      doc_type: "sale_return",
      original_on_account: "-30.00",
      settlements: [
        {
          id: "refund",
          method: "cash",
          amount: "60.00",
          terminal_reference: null,
          cash_session_id: null,
        },
      ],
    }
    expect(invoiceTotals(returned)).toEqual({
      subtotal: "100.00",
      discount: "10.00",
      total: "90.00",
    })
  })

  it("adds the service charge and tip lines to the total, not the subtotal", () => {
    const charge = (lineNo: number, memo: string, amount: string) => ({
      ...invoice.lines[0],
      line_no: lineNo,
      line_kind: "charge",
      variant_id: null,
      quantity: "1",
      unit_price: amount,
      line_amount: amount,
      memo,
    })
    expect(
      invoiceTotals({
        ...invoice,
        lines: [
          ...invoice.lines,
          { ...charge(2, "discount", "10.00"), line_kind: "account" },
          charge(3, "service_charge", "9.00"),
          charge(4, "tip", "5.00"),
        ],
      })
    ).toEqual({
      subtotal: "100.00",
      discount: "10.00",
      total: "104.00",
      service_charge: "9.00",
      tip: "5.00",
    })
  })
})
