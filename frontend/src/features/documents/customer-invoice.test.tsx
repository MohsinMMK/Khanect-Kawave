import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import { unrecordedLineIdentity, type DocumentView } from "@/lib/types"
import { CustomerInvoice } from "./customer-invoice"

function invoice(overrides: Partial<DocumentView> = {}): DocumentView {
  return {
    id: "sale-status",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-STATUS-1",
    period_id: "p1",
    party_id: null,
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: "2026-09-13T09:00:00Z",
    journal_id: "j1",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [
      {
        line_no: 1,
        line_kind: "account",
        variant_id: null,
        device_id: null,
        service_id: null,
        quantity: "1",
        unit_price: "100.00",
        unit_cost: null,
        line_amount: "100.00",
        memo: "Repair",
        identity: unrecordedLineIdentity,
      },
    ],
    settlements: [],
    original_on_account: "0.00",
    journal_lines: [],
    ...overrides,
  }
}

describe("CustomerInvoice status", () => {
  it("prints no status on a saved invoice", () => {
    render(<CustomerInvoice document={invoice()} shopName="Shop" />)
    expect(screen.queryByText(/^Status:/)).not.toBeInTheDocument()
  })

  it("prints Cancelled on a cancelled invoice, which stays posted", () => {
    // A cancel keeps the sale `posted` and sets the server's `reversed` flag.
    render(
      <CustomerInvoice document={invoice({ reversed: true })} shopName="Shop" />
    )
    expect(screen.getByText("Status: Cancelled")).toBeInTheDocument()
  })
})
