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

describe("CustomerInvoice with its own look (template v2)", () => {
  const look = {
    layout: "split" as const,
    accent: "#005f7a",
    spacing: "tight" as const,
    show_logo: true,
    show_line_details: true,
    show_discount: false,
    show_terms: true,
  }

  it("keeps the original paper when the invoice has no look", () => {
    const { container } = render(
      <CustomerInvoice document={invoice()} shopName="Shop" />
    )
    expect(container.querySelector("[data-template='2']")).toBeNull()
    expect(screen.getByText("Payment summary")).toBeInTheDocument()
  })

  it("draws the new paper with the frozen title, layout and accent", () => {
    const { container } = render(
      <CustomerInvoice
        document={invoice({
          appearance: look,
          title: "Phones and setup",
          original_on_account: "100.00",
          lines: [],
        })}
        shopName="Shop"
      />
    )
    const paper = container.querySelector("[data-template='2']")
    expect(paper).toHaveAttribute("data-layout", "split")
    expect(paper).toHaveAttribute("data-spacing", "tight")
    expect(paper).toHaveAttribute("data-doc-accent", "cyan")
    expect(screen.getByRole("heading", { name: "Invoice" })).toBeInTheDocument()
    expect(screen.getByText("Phones and setup")).toBeInTheDocument()
    expect(screen.getByText("Invoice no.")).toBeInTheDocument()
    expect(screen.getByText("Bill to")).toBeInTheDocument()
    // Like the PDF, the new paper never prints Paid or a balance.
    expect(screen.queryByText("Balance due")).not.toBeInTheDocument()
    expect(screen.queryByText("Paid")).not.toBeInTheDocument()
    expect(screen.queryByText("Payment summary")).not.toBeInTheDocument()
    // Discount is off and zero, so it is not printed.
    expect(screen.queryByText("Discount")).not.toBeInTheDocument()
  })

  it("ignores an accent outside the allow-list, and Simple does not change the new paper", () => {
    const { container, rerender } = render(
      <CustomerInvoice
        document={invoice({ appearance: { ...look, accent: "red" } })}
        shopName="Shop"
      />
    )
    expect(container.querySelector("[data-template='2']")).toHaveAttribute(
      "data-doc-accent",
      "ink"
    )
    rerender(
      <CustomerInvoice
        document={invoice({ appearance: look })}
        shopName="Shop"
        template="simple"
      />
    )
    expect(container.querySelector("[data-template='2']")).not.toBeNull()
  })

  it("still prints Cancelled on the new paper", () => {
    render(
      <CustomerInvoice
        document={invoice({ appearance: look, reversed: true })}
        shopName="Shop"
      />
    )
    expect(screen.getByText("Status: Cancelled")).toBeInTheDocument()
  })
})
