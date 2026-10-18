import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { formatQatarPostedOn } from "@/lib/posted-on"
import { unrecordedLineIdentity, type DocumentView } from "@/lib/types"
import { CustomerInvoice } from "./customer-invoice"
import { InvoicePrint } from "./invoice-print"
import { SalesInvoice } from "./sales-invoice"

function invoice(overrides: Partial<DocumentView> = {}): DocumentView {
  return {
    id: "sale-test",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-TEST-42",
    period_id: "p1",
    party_id: "customer-1",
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
        line_kind: "device",
        variant_id: "v1",
        device_id: "d1",
        service_id: null,
        quantity: "1.0000",
        unit_price: "1500.00",
        unit_cost: "999.00",
        line_amount: "1500.00",
        memo: "",
        identity: {
          ...unrecordedLineIdentity,
          recorded_at_posting: true,
          product_name: "Posted phone",
          sku: "PHONE-1",
          imeis: ["111111111111111", "222222222222222"],
          serial: "POSTED-SERIAL",
        },
      },
      {
        line_no: 2,
        line_kind: "account",
        variant_id: null,
        device_id: null,
        service_id: null,
        quantity: "1",
        unit_price: "100.00",
        unit_cost: null,
        line_amount: "100.00",
        memo: "discount",
        identity: unrecordedLineIdentity,
      },
    ],
    settlements: [
      {
        id: "cash",
        method: "cash",
        amount: "1000.00",
        terminal_reference: null,
        cash_session_id: null,
      },
    ],
    original_on_account: "400.00",
    journal_lines: [
      {
        line_no: 1,
        account_id: "PRIVATE-COST-ACCOUNT",
        debit: "999.00",
        credit: "0.00",
        memo: "private memo",
        party_id: null,
      },
    ],
    ...overrides,
  }
}

async function renderScreen(document: DocumentView, showItems = true) {
  const root = createRootRoute({
    component: () => (
      <SalesInvoice
        document={document}
        partyName="Customer name today"
        showItems={showItems}
      />
    ),
  })
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  const result = render(<RouterProvider router={router} />)
  await screen.findByRole("region", { name: "Invoice facts" })
  return result
}

afterEach(() => vi.restoreAllMocks())

describe("CustomerInvoice", () => {
  it("prints discount-adjusted totals and stored credit without exposing staff economics", () => {
    const document = invoice({ original_on_account: "350.00" })
    const { container } = render(
      <CustomerInvoice
        document={document}
        partyName="Customer"
        shopName="Verified shop"
      />
    )
    expect(screen.getAllByText("QAR 1,400.00")).toHaveLength(2)
    expect(screen.getByText("QAR 100.00")).toBeInTheDocument()
    expect(screen.getByText("QAR 350.00")).toBeInTheDocument()
    expect(screen.queryByText("QAR 400.00")).not.toBeInTheDocument()
    expect(container).not.toHaveTextContent("999.00")
    expect(container).not.toHaveTextContent("PRIVATE-COST-ACCOUNT")
    expect(container).not.toHaveTextContent("private memo")
    expect(
      screen.getByRole("heading", { name: "Verified shop" })
    ).toBeInTheDocument()
    expect(screen.getByText("IMEI 111111111111111")).toBeInTheDocument()
    expect(screen.getByText("IMEI 222222222222222")).toBeInTheDocument()
    expect(screen.getByText("Serial POSTED-SERIAL")).toBeInTheDocument()
  })

  it("shows every recorded tender but prints on-account once from the authoritative amount", () => {
    const document = invoice()
    document.settlements.push(
      {
        id: "card",
        method: "card",
        amount: "125.00",
        terminal_reference: "TERMINAL-ABC",
        cash_session_id: null,
      },
      {
        id: "credit",
        method: "on_account",
        amount: "9999.00",
        terminal_reference: null,
        cash_session_id: null,
      }
    )
    render(<CustomerInvoice document={document} />)
    expect(screen.getByText("Cash received")).toBeInTheDocument()
    expect(screen.getByText("Card received")).toBeInTheDocument()
    expect(screen.getByText("Reference: TERMINAL-ABC")).toBeInTheDocument()
    expect(screen.getAllByText("On account at sale")).toHaveLength(1)
    expect(screen.queryByText("QAR 9,999.00")).not.toBeInTheDocument()
    expect(
      screen.getByText(/Later payments are not included/)
    ).toBeInTheDocument()
  })

  it("handles missing identity, walk-in customers, no payments and empty invoices honestly", () => {
    const document = invoice({
      party_id: null,
      settlements: [],
      original_on_account: "0.00",
    })
    document.lines = [
      { ...document.lines[0], identity: unrecordedLineIdentity },
    ]
    const { rerender } = render(<CustomerInvoice document={document} />)
    expect(screen.getByText("Walk-in customer")).toBeInTheDocument()
    expect(screen.getByText("Shop name unavailable")).toBeInTheDocument()
    expect(
      screen.getByText("IMEI or serial number not recorded")
    ).toBeInTheDocument()
    expect(screen.getByText("No payment recorded.")).toBeInTheDocument()
    expect(screen.queryByText("Posted phone")).not.toBeInTheDocument()
    rerender(<CustomerInvoice document={{ ...document, lines: [] }} />)
    expect(screen.getByText("No item lines recorded.")).toBeInTheDocument()
  })

  it("prints frozen customer reference and notes on the detailed paper only", () => {
    const plain = render(<CustomerInvoice document={frozenInvoice()} />)
    const withoutPresentation = plain.container.innerHTML
    plain.unmount()
    const nullDocument = frozenInvoice()
    nullDocument.render_document!.presentation = null
    const nulled = render(<CustomerInvoice document={nullDocument} />)
    // Absent presentation keeps the paper byte-identical.
    expect(nulled.container.innerHTML).toBe(withoutPresentation)
    nulled.unmount()

    const document = frozenInvoice()
    document.render_document!.presentation = {
      customer_reference: "PO-7781",
      customer_notes: "Deliver to the back office.\nCall first.",
    }
    const detailed = render(<CustomerInvoice document={document} />)
    const details = screen.getByRole("region", {
      name: "Details when saved",
    })
    expect(details).toHaveTextContent("Customer referencePO-7781")
    expect(details).toHaveTextContent(
      "NotesDeliver to the back office. Call first."
    )
    detailed.unmount()

    render(<CustomerInvoice document={document} template="simple" />)
    expect(screen.queryByText("PO-7781")).not.toBeInTheDocument()
    expect(screen.queryByText(/Deliver to the back office/)).toBeNull()
  })

  it("prints the unit captured with a quantity line", () => {
    const document = invoice({ original_on_account: "0.00", settlements: [] })
    document.lines = [
      {
        ...document.lines[0],
        line_kind: "accessory",
        device_id: null,
        quantity: "2.0000",
        unit_price: "10.00",
        line_amount: "20.00",
        identity: {
          ...unrecordedLineIdentity,
          recorded_at_posting: true,
          product_name: "Rice",
          variant_name: "Basmati",
          sku: "RICE-1",
          base_unit_name: "Kilogram",
          base_unit_symbol: "kg",
        },
      },
    ]

    render(<CustomerInvoice document={document} />)
    expect(screen.getByText(/2 kg ×/)).toBeInTheDocument()
  })
})

describe("SalesInvoice", () => {
  it("keeps staff accounting collapsed and leaves the title and actions to the page header", async () => {
    const user = userEvent.setup()
    await renderScreen(invoice())
    const details = screen.getByText("Staff accounting").closest("details")
    expect(details).not.toHaveAttribute("open")
    await user.click(screen.getByText("Staff accounting"))
    expect(details).toHaveAttribute("open")
    // The page header owns the single h1, Print / PDF and the Actions menu.
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument()
    expect(screen.queryByRole("link")).not.toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
    expect(
      screen.getByRole("heading", { level: 2, name: "Items" })
    ).toBeInTheDocument()
  })

  it("states recorded due date and terms as facts, or that none were recorded", async () => {
    const { unmount } = await renderScreen(frozenInvoice())
    const facts = screen.getByRole("region", { name: "Invoice facts" })
    expect(facts).toHaveTextContent("Due date and terms")
    expect(facts).toHaveTextContent("Due 27 Sep 2026 · 14-day terms")
    expect(facts).toHaveTextContent("Customer at issue")
    expect(facts).toHaveTextContent(
      "Shop and customer details as they were when saved."
    )
    unmount()
    await renderScreen(invoice())
    expect(
      screen.getByRole("region", { name: "Invoice facts" })
    ).toHaveTextContent("No due date recorded")
  })

  it("shows frozen customer reference and notes only when the snapshot records them", async () => {
    const doc = frozenInvoice()
    const { unmount } = await renderScreen(doc)
    expect(screen.queryByText("Customer reference")).not.toBeInTheDocument()
    expect(screen.queryByText("Customer notes")).not.toBeInTheDocument()
    unmount()
    doc.render_document!.presentation = {
      customer_reference: "PO-7781",
      customer_notes: "Deliver to the back office.",
    }
    await renderScreen(doc)
    const facts = screen.getByRole("region", { name: "Invoice facts" })
    expect(facts).toHaveTextContent("Customer referencePO-7781")
    expect(facts).toHaveTextContent("Customer notesDeliver to the back office.")
  })

  it("lists the frozen customer details in the facts, or nothing when none were recorded", async () => {
    const { unmount } = await renderScreen(frozenInvoice())
    const facts = screen.getByRole("region", { name: "Invoice facts" })
    expect(facts).toHaveTextContent("Customer details")
    expect(facts).toHaveTextContent("Original customer address")
    expect(facts).toHaveTextContent("+974 4000 0000")
    expect(facts).toHaveTextContent("customer@original.test")
    unmount()
    await renderScreen(invoice())
    expect(screen.queryByText("Customer details")).not.toBeInTheDocument()
  })

  it("omits the items panel when the paper preview shows the items", async () => {
    await renderScreen(invoice(), false)
    expect(
      screen.queryByRole("heading", { name: "Items" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "When saved" })
    ).toBeInTheDocument()
  })

  it("omits redacted staff fields and avoids a misleading settlement bar when facts do not reconcile", async () => {
    const document = invoice({
      journal_lines: [],
      original_on_account: "350.00",
    })
    document.lines = document.lines.map((line) => ({
      ...line,
      unit_cost: null,
    }))
    const { container } = await renderScreen(document)
    expect(screen.queryByText("Staff accounting")).not.toBeInTheDocument()
    expect(container.querySelector(".invoice-payment-bar")).toBeNull()
    expect(
      screen.getByRole("region", { name: "Invoice totals when saved" })
    ).toHaveTextContent("QAR 350.00")
  })
})

describe("InvoicePrint", () => {
  it("switches paper for the preview and print copy, prints, and cleans up after route unmount", async () => {
    const user = userEvent.setup()
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined)
    const { unmount } = render(
      <InvoicePrint document={invoice()} shopName="Test shop" />
    )
    await user.click(screen.getByRole("button", { name: "Print / PDF" }))
    const dialog = await screen.findByRole("dialog", { name: "Print / PDF" })
    const select = within(dialog).getByRole("combobox", { name: "Paper size" })
    for (const format of ["a5", "thermal", "a4"]) {
      await user.selectOptions(select, format)
      expect(dialog.querySelector(`.invoice-paper-${format}`)).not.toBeNull()
      expect(
        document.querySelector(`.invoice-print-root.invoice-paper-${format}`)
      ).not.toBeNull()
    }
    expect(dialog).not.toHaveTextContent("PRIVATE-COST-ACCOUNT")
    // Without a PDF capability the dialog is print-only.
    expect(
      within(dialog).queryByRole("button", { name: /PDF/ })
    ).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Print" }))
    await waitFor(() => expect(print).toHaveBeenCalledOnce())
    unmount()
    expect(document.querySelector(".invoice-print-root")).toBeNull()
  })
})

function frozenInvoice(): DocumentView {
  return invoice({
    render_document: {
      contract_version: 1,
      document_id: "sale-test",
      document_type: "sale",
      document_number: "SI-TEST-42",
      snapshot_version: 1,
      identity_provenance: "recorded_at_issue",
      issuer: {
        name: "Business at issue",
        address: "Original business address",
        phone: null,
        email: "billing@original.test",
      },
      party_id: "customer-1",
      customer: {
        name: "Customer at issue",
        address: "Original customer address",
        phone: "+974 4000 0000",
        email: "customer@original.test",
      },
      currency: "QAR",
      issued_at: "2026-09-13T09:00:00Z",
      tax_status: "not_configured",
      tax_applied: false,
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          quantity: "3.0000",
          unit_price: "7.00",
          gross_amount: "21.00",
          net_amount: "19.99",
          identity: {
            recorded_at_posting: true,
            brand: null,
            product_name: "Frozen cable",
            variant_name: null,
            sku: "FROZEN-1",
            service_name: null,
            base_unit_name: null,
            base_unit_symbol: "pc",
            pack_name: null,
            pack_symbol: null,
            transaction_quantity: null,
            transaction_unit_price: null,
            imeis: [],
            serial: null,
          },
        },
      ],
      amounts: {
        subtotal: "21.00",
        discount: "1.01",
        tax: "0.00",
        total: "19.99",
      },
      original_on_account: "4.00",
      terms: {
        payment_terms_days: 14,
        due_on: "2026-09-27",
        provenance: "recorded",
      },
      references: { originating_document_id: null, linked_document_id: null },
    },
  })
}

describe("frozen document contract v1", () => {
  it("renders original identities, canonical lines and exact amounts after profiles change", () => {
    const { container } = render(
      <CustomerInvoice
        document={{ ...frozenInvoice(), doc_number: "CURRENT-NUMBER" }}
        partyName="Renamed customer"
        shopName="Renamed business"
        template="detailed"
      />
    )
    expect(
      screen.getByRole("heading", { name: "Business at issue" })
    ).toBeInTheDocument()
    expect(screen.getByText("Customer at issue")).toBeInTheDocument()
    expect(screen.getByText("Frozen cable")).toBeInTheDocument()
    expect(container).toHaveTextContent("SI-TEST-42")
    expect(container).not.toHaveTextContent("CURRENT-NUMBER")
    expect(screen.getByText("customer@original.test")).toBeInTheDocument()
    expect(screen.getByText("Due 2026-09-27")).toBeInTheDocument()
    expect(container).toHaveTextContent("QAR 19.99")
    expect(container).toHaveTextContent("QAR 4.00")
    expect(container).not.toHaveTextContent("QAR 400.00")
    expect(container).not.toHaveTextContent("Posted phone")
    expect(container).not.toHaveTextContent("Renamed customer")
    expect(container).not.toHaveTextContent("Renamed business")
    expect(container).not.toHaveTextContent("PRIVATE-COST-ACCOUNT")
  })
  it("uses the same frozen retail facts in both templates and limits rich identity, terms and references to Detailed", () => {
    const doc = frozenInvoice()
    const snapshot = doc.render_document!
    snapshot.issuer = {
      ...snapshot.issuer,
      legal_name: "Original Business WLL",
      contact_name: "Original billing contact",
      phone: "+974 4000 1111",
    }
    snapshot.customer = {
      ...snapshot.customer!,
      legal_name: "Original Customer WLL",
      contact_name: "Original purchasing contact",
    }
    snapshot.references.originating_document_id = "ORIGINAL-SALE-17"
    snapshot.accepted_offer = {
      business_id: "business",
      quote_id: "quote",
      revision_id: "revision",
      snapshot_hash: "a".repeat(64),
      offered_terms: "Approved delivery on Friday",
      customer_reference: "CUSTOMER-PO-42",
      payment_terms_days: 14,
    }
    doc.settlements = [{ ...doc.settlements[0], amount: "15.99" }]
    const originalSnapshot = JSON.stringify(snapshot)
    const richValues = [
      "Original Business WLL",
      "Original billing contact",
      "Original business address",
      "+974 4000 1111",
      "billing@original.test",
      "Original Customer WLL",
      "Original purchasing contact",
      "Original customer address",
      "+974 4000 0000",
      "customer@original.test",
      "14 days",
      "Due 2026-09-27",
      "CUSTOMER-PO-42",
      "Approved delivery on Friday",
      "ORIGINAL-SALE-17",
    ]
    const props = {
      document: {
        ...doc,
        doc_number: "CURRENT-NUMBER",
        posted_at: "2026-10-02T10:00:00Z",
      },
      partyName: "Changed current customer",
      shopName: "Changed current business",
    }
    const view = render(<CustomerInvoice {...props} template="simple" />)
    for (const template of ["simple", "detailed", "simple"] as const) {
      view.rerender(<CustomerInvoice {...props} template={template} />)
      expect(
        screen.getByRole("heading", {
          name: template === "simple" ? "Receipt" : "Invoice",
        })
      ).toBeInTheDocument()
      for (const value of richValues) {
        if (template === "detailed")
          expect(view.container).toHaveTextContent(value)
        else expect(view.container).not.toHaveTextContent(value)
      }
      const details = screen.queryByRole("region", {
        name: "Details when saved",
      })
      if (template === "detailed") expect(details).toBeInTheDocument()
      else expect(details).not.toBeInTheDocument()
      for (const value of [
        "Business at issue",
        "Customer at issue",
        "SI-TEST-42",
        "Original date unavailable",
        formatQatarPostedOn("2026-09-13T09:00:00Z"),
        "Shop and customer details as they were when saved.",
        "Frozen cable",
        "3 pc × QAR 7.00",
        "QAR 21.00",
        "QAR 1.01",
        "QAR 19.99",
        "Cash received",
        "QAR 15.99",
        "On account at sale",
        "QAR 4.00",
        "Later payments are not included.",
        "No tax applied; not a tax invoice.",
      ])
        expect(view.container).toHaveTextContent(value)
      expect(screen.getAllByText("QAR 19.99")).toHaveLength(3)
      for (const value of [
        "CURRENT-NUMBER",
        formatQatarPostedOn("2026-10-02T10:00:00Z"),
        "Changed current customer",
        "Changed current business",
        "Posted phone",
        "QAR 400.00",
        "QAR 1,400.00",
        "999.00",
        "PRIVATE-COST-ACCOUNT",
        "private memo",
      ])
        expect(view.container).not.toHaveTextContent(value)
      expect(JSON.stringify(doc.render_document)).toBe(originalSnapshot)
    }
  })
  it("keeps walk-in simple receipt free of optional rich contact and terms blocks", () => {
    const doc = frozenInvoice()
    doc.party_id = null
    doc.render_document = {
      ...doc.render_document!,
      party_id: null,
      customer: null,
    }
    render(<CustomerInvoice document={doc} template="simple" />)
    expect(screen.getByRole("heading", { name: "Receipt" })).toBeInTheDocument()
    expect(screen.getByText("Walk-in customer")).toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Details when saved" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("billing@original.test")).not.toBeInTheDocument()
  })
  it("marks legacy identity as unavailable instead of substituting today's profiles", () => {
    const doc = frozenInvoice()
    doc.render_document = {
      ...doc.render_document!,
      snapshot_version: 0,
      identity_provenance: "legacy_unknown",
      issuer: { name: null, address: null, phone: null, email: null },
      customer: { name: null, address: null, phone: null, email: null },
    }
    render(
      <CustomerInvoice
        document={doc}
        partyName="Current customer"
        shopName="Current shop"
      />
    )
    expect(
      screen.getByText("Original customer name unavailable")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", {
        name: "Original shop name unavailable",
      })
    ).toBeInTheDocument()
    expect(screen.queryByText("Current customer")).not.toBeInTheDocument()
    expect(screen.queryByText("Current shop")).not.toBeInTheDocument()
    expect(
      screen.getByText(/Details were not kept when this was saved/)
    ).toBeInTheDocument()
  })
})

describe("accepted offer evidence", () => {
  it("prints the accepted reference and offered terms only in the detailed historical template", () => {
    const doc = frozenInvoice()
    doc.render_document!.accepted_offer = {
      business_id: "business",
      quote_id: "quote",
      revision_id: "revision",
      snapshot_hash: "a".repeat(64),
      offered_terms: "Approved delivery on Friday",
      customer_reference: "CUSTOMER-PO-42",
      payment_terms_days: 14,
    }
    const view = render(<CustomerInvoice document={doc} template="detailed" />)
    expect(view.container).toHaveTextContent("CUSTOMER-PO-42")
    expect(view.container).toHaveTextContent("Approved delivery on Friday")
    view.rerender(<CustomerInvoice document={doc} template="simple" />)
    expect(view.container).not.toHaveTextContent("CUSTOMER-PO-42")
    expect(view.container).not.toHaveTextContent("Approved delivery on Friday")
  })
})

describe("recorded commercial identity", () => {
  it("prints captured legal/contact facts only in detailed output without inferring missing legacy facts", () => {
    const doc = frozenInvoice()
    doc.render_document!.customer!.legal_name = "Original Customer WLL"
    doc.render_document!.customer!.contact_name = "Original purchasing contact"
    const view = render(
      <CustomerInvoice
        document={doc}
        partyName="Changed current profile"
        template="detailed"
      />
    )
    expect(view.container).toHaveTextContent(
      "Legal name: Original Customer WLL"
    )
    expect(view.container).toHaveTextContent(
      "Contact: Original purchasing contact"
    )
    expect(view.container).not.toHaveTextContent("Changed current profile")
    view.rerender(<CustomerInvoice document={doc} template="simple" />)
    expect(view.container).not.toHaveTextContent("Original Customer WLL")
    view.rerender(
      <CustomerInvoice document={frozenInvoice()} template="detailed" />
    )
    expect(view.container).not.toHaveTextContent("Legal name:")
    expect(view.container).not.toHaveTextContent("Contact:")
  })
})

describe("company billed buyer", () => {
  it.each(["1.0000", "400.0000"])(
    "keeps recorded company identity primary at quantity %s",
    (quantity) => {
      const doc = frozenInvoice()
      const snapshot = doc.render_document!
      snapshot.customer = {
        ...snapshot.customer!,
        entity_type: "company",
        name: "Recorded Demo Company",
        contact_name: "Recorded purchasing contact",
      }
      snapshot.lines[0]!.quantity = quantity
      const original = JSON.stringify(snapshot)
      const view = render(
        <CustomerInvoice
          document={doc}
          partyName="Current renamed person"
          template="detailed"
        />
      )
      const buyer = screen.getByText("Customer company").parentElement!
      expect(buyer).toHaveTextContent("Recorded Demo Company")
      expect(buyer).not.toHaveTextContent("Recorded purchasing contact")
      expect(
        screen.getByText("Contact person: Recorded purchasing contact")
      ).toBeInTheDocument()
      expect(view.container).not.toHaveTextContent("Current renamed person")
      expect(JSON.stringify(snapshot)).toBe(original)
      view.rerender(<CustomerInvoice document={doc} template="simple" />)
      expect(screen.getByText("Recorded Demo Company")).toBeInTheDocument()
      expect(view.container).not.toHaveTextContent(
        "Recorded purchasing contact"
      )
      expect(JSON.stringify(snapshot)).toBe(original)
    }
  )
})

describe("frozen economic date in document preview/print", () => {
  function datedInvoice() {
    const doc = frozenInvoice()
    return {
      ...doc,
      posted_at: "2030-01-01T00:00:00Z",
      render_document: {
        ...doc.render_document!,
        issued_at: "2026-10-02T10:00:00Z",
        transaction_date: "2026-06-01",
        transaction_date_source: "explicit" as const,
        backdate_reason: "PRIVATE-DATE-REASON",
        transaction_sequence: 884414,
      },
    }
  }
  it.each(["simple", "detailed"] as const)(
    "keeps frozen June date and actual October recorded time in %s output",
    (template) => {
      const doc = datedInvoice()
      const before = JSON.stringify(doc.render_document)
      const { container } = render(
        <CustomerInvoice document={doc} template={template} />
      )
      expect(container).toHaveTextContent("Date1 June 2026")
      expect(container).toHaveTextContent("Date entered by staff.")
      expect(container).toHaveTextContent("Saved at")
      expect(container).toHaveTextContent(
        formatQatarPostedOn("2026-10-02T10:00:00Z")
      )
      expect(container).not.toHaveTextContent("2030")
      expect(container).not.toHaveTextContent("backdate_reason")
      expect(container).not.toHaveTextContent("transaction_sequence")
      expect(container).not.toHaveTextContent("PRIVATE-DATE-REASON")
      expect(container).not.toHaveTextContent("884414")
      expect(JSON.stringify(doc.render_document)).toBe(before)
    }
  )
  it("keeps screen facts and posting timeline tied to the sealed actual issue time", async () => {
    const { container } = await renderScreen(datedInvoice())
    const header = screen.getByRole("region", { name: "Invoice facts" })
    expect(header).toHaveTextContent("Date1 June 2026")
    expect(header).toHaveTextContent("Saved at")
    expect(header).toHaveTextContent(
      formatQatarPostedOn("2026-10-02T10:00:00Z")
    )
    expect(container.querySelector(".invoice-timeline")).toHaveTextContent(
      formatQatarPostedOn("2026-10-02T10:00:00Z")
    )
    expect(header).not.toHaveTextContent("2030")
  })
  it("uses identical frozen date facts in preview and offscreen A4/A5/80 mm print copies", async () => {
    const user = userEvent.setup()
    const { unmount } = render(<InvoicePrint document={datedInvoice()} />)
    await user.click(screen.getByRole("button", { name: "Print / PDF" }))
    const dialog = await screen.findByRole("dialog")
    for (const paper of ["a4", "a5", "thermal"]) {
      await user.selectOptions(
        within(dialog).getByLabelText("Paper size"),
        paper
      )
      const preview = dialog.querySelector(".customer-invoice")!
      const printed = document.querySelector(
        ".invoice-print-root .customer-invoice"
      )!
      for (const output of [preview, printed]) {
        expect(output).toHaveTextContent("1 June 2026")
        expect(output).toHaveTextContent("Saved at")
        expect(output).toHaveTextContent(
          formatQatarPostedOn("2026-10-02T10:00:00Z")
        )
        expect(output).not.toHaveTextContent("2030")
      }
    }
    unmount()
  })
})

describe("frozen issuer presentation (0079)", () => {
  it("keeps the paper byte-identical when no presentation was frozen", () => {
    for (const template of ["detailed", "simple"] as const) {
      const plain = render(
        <CustomerInvoice document={frozenInvoice()} template={template} />
      )
      const baseline = plain.container.innerHTML
      plain.unmount()
      const nulled = frozenInvoice()
      nulled.render_document!.issuer_presentation = null
      const view = render(
        <CustomerInvoice document={nulled} template={template} />
      )
      expect(view.container.innerHTML).toBe(baseline)
      expect(view.container.querySelector("img")).toBeNull()
      view.unmount()
    }
  })

  it("prints the frozen logo, payment details, return policy and footer", () => {
    const document = frozenInvoice()
    document.render_document!.issuer_presentation = {
      logo: { asset_id: "asset-7", sha256: "f".repeat(64), mime: "image/png" },
      payment_details: "QNB Doha\nIBAN QA00 1234",
      return_policy: "Returns within 7 days.",
      footer_text: "Thank you for shopping with us.",
    }
    const { container } = render(
      <CustomerInvoice document={document} headingLevel={2} />
    )
    const logo = container.querySelector("img.invoice-paper-logo")
    // The frozen asset, never the current settings logo.
    expect(logo).toHaveAttribute("src", "/api/business-logos/asset-7")
    expect(logo).toHaveAttribute("alt", "")
    expect(
      screen.getByRole("heading", { level: 2, name: "Business at issue" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("region", { name: "Payment details" })
    ).toHaveTextContent("QNB Doha IBAN QA00 1234")
    expect(
      screen.getByRole("region", { name: "Return policy" })
    ).toHaveTextContent("Returns within 7 days.")
    expect(
      container.querySelector(".invoice-paper-footer-text")
    ).toHaveTextContent("Thank you for shopping with us.")
  })

  it("shows reference and notes on the Simple receipt only with the frozen flag", () => {
    const document = frozenInvoice()
    document.render_document!.presentation = {
      customer_reference: "PO-7781",
      customer_notes: "Call first.",
    }
    const hidden = render(
      <CustomerInvoice document={document} template="simple" />
    )
    expect(screen.queryByText("PO-7781")).toBeNull()
    hidden.unmount()

    document.render_document!.issuer_presentation = {
      receipt_shows_reference_notes: true,
    }
    render(<CustomerInvoice document={document} template="simple" />)
    const facts = screen.getByRole("region", {
      name: "Customer reference and notes",
    })
    expect(facts).toHaveTextContent("Customer referencePO-7781")
    expect(facts).toHaveTextContent("NotesCall first.")
  })
})

describe("invoice terms override and line discounts (0081)", () => {
  it("prints a frozen line discount under the price and says when terms were changed", async () => {
    const document = frozenInvoice()
    const snapshot = document.render_document!
    snapshot.lines[0] = {
      ...snapshot.lines[0],
      net_amount: "18.90",
      line_discount_amount: "2.10",
      line_discount_percent: "10.00",
    }
    snapshot.terms = {
      payment_terms_days: 45,
      due_on: "2026-10-28",
      provenance: "invoice_override",
    }
    const paper = render(
      <CustomerInvoice document={document} template="detailed" />
    )
    expect(
      screen.getByText("Line discount −QAR 2.10 (10%)")
    ).toBeInTheDocument()
    expect(paper.container).toHaveTextContent("QAR 18.90")
    paper.unmount()

    await renderScreen(document)
    expect(
      screen.getByRole("region", { name: "Invoice facts" })
    ).toHaveTextContent(
      "Due 28 Oct 2026 · 45-day terms (changed for this invoice)"
    )
  })
})
