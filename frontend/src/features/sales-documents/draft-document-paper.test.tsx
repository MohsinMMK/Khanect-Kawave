import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { DEFAULT_DOCUMENT_APPEARANCE } from "./document-look"
import { DraftDocumentPaper, DraftLookPaper } from "./draft-document-paper"
import type { DraftLookSource } from "./draft-look-model"
import { PaperPreview } from "./paper-preview"

const rows = [
  {
    key: "a",
    title: "USB-C cable",
    identity: ["SKU CABLE-1"],
    quantityLabel: "2 pc",
    unitPrice: "10.00",
    amount: "20.00",
  },
  {
    key: "b",
    title: "Screen fitting",
    identity: [],
    quantityLabel: "1",
    unitPrice: "15.00",
    amount: null,
  },
]

describe("DraftDocumentPaper", () => {
  it("labels an unposted invoice without a number, h1 or QR code", () => {
    render(
      <PaperPreview label="Invoice preview">
        <DraftDocumentPaper
          kind="invoice"
          issuerName="Kawave shop"
          customer={{ name: "Noor Trading" }}
          lines={rows}
          totals={{ subtotal: "35.00", discount: "5.00", total: "30.00" }}
          reference="PO-77"
          notes="Deliver Thursday"
          expectedTermsDays={14}
        />
      </PaperPreview>
    )
    expect(
      screen.getByRole("region", { name: "Invoice preview" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { level: 2, name: "Kawave shop" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { level: 3, name: "Invoice" })
    ).toBeInTheDocument()
    expect(screen.getByText("Draft — not final")).toBeInTheDocument()
    expect(
      screen.getByText("Number given when the invoice is saved")
    ).toBeInTheDocument()
    expect(screen.getByText("Noor Trading")).toBeInTheDocument()
    expect(screen.getByText("PO-77")).toBeInTheDocument()
    expect(screen.getByText("14 days")).toBeInTheDocument()
    expect(screen.getByText("Deliver Thursday")).toBeInTheDocument()
    const table = screen.getByRole("table", { name: "Invoice items" })
    expect(within(table).getByText("USB-C cable")).toBeInTheDocument()
    expect(within(table).getByText("—")).toBeInTheDocument()
    expect(screen.getByText("Discount")).toBeInTheDocument()
  })

  it("shows a saved quote draft's number and a walk-in quotation that withholds incomplete totals", () => {
    render(
      <DraftDocumentPaper
        kind="quotation"
        issuerName="Kawave shop"
        customer={null}
        lines={[]}
        totals={null}
        draftNumber="QT-000001"
      />
    )
    expect(screen.getByText("QT-000001")).toBeInTheDocument()
    expect(screen.getByText("Kept when the quote is sent")).toBeInTheDocument()
    expect(screen.getByText("Draft — not final")).toBeInTheDocument()

    cleanup()
    render(
      <DraftDocumentPaper
        kind="quotation"
        issuerName="Kawave shop"
        customer={null}
        lines={[]}
        totals={null}
      />
    )
    expect(screen.getByText("Walk-in customer")).toBeInTheDocument()
    expect(
      screen.getByText("Number given when the draft is first saved")
    ).toBeInTheDocument()
    expect(screen.getByText("Items you add appear here.")).toBeInTheDocument()
    expect(
      screen.getByText("Totals appear when every line has a valid amount.")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Draft details" })
    ).not.toBeInTheDocument()
  })
})

describe("PaperPreview", () => {
  afterEach(() => vi.restoreAllMocks())

  it("scales the fixed-width paper down to the pane, never up, and previews current branding as frozen at posting", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(397)
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(794)
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1122)
    render(
      <PaperPreview>
        <p>Paper</p>
      </PaperPreview>
    )
    const canvas = screen.getByRole("region", { name: "Document preview" })
    expect(canvas.style.getPropertyValue("--paper-preview-scale")).toBe("0.5")
    expect(canvas.style.getPropertyValue("--paper-preview-frame-width")).toBe(
      "397px"
    )
    expect(canvas.style.getPropertyValue("--paper-preview-frame-height")).toBe(
      "561px"
    )
    cleanup()

    // A pane wider than the paper keeps it at full size.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(2000)
    render(
      <PaperPreview>
        <p>Paper</p>
      </PaperPreview>
    )
    expect(
      screen
        .getByRole("region", { name: "Document preview" })
        .style.getPropertyValue("--paper-preview-scale")
    ).toBe("1")

    cleanup()
    const { container, rerender } = render(
      <DraftDocumentPaper
        kind="invoice"
        issuerName="Kawave shop"
        customer={null}
        lines={rows}
        totals={null}
      />
    )
    const without = container.innerHTML
    expect(container.querySelector("img")).toBeNull()
    rerender(
      <DraftDocumentPaper
        kind="invoice"
        issuerName="Kawave shop"
        customer={null}
        lines={rows}
        totals={null}
        presentation={null}
      />
    )
    expect(container.innerHTML).toBe(without)
    rerender(
      <DraftDocumentPaper
        kind="quotation"
        issuerName="Kawave shop"
        customer={null}
        lines={rows}
        totals={null}
        presentation={{
          logoSrc: "/api/settings/logo?v=abc",
          paymentDetails: "QNB 1234",
          returnPolicy: "7-day returns",
          footerText: "Thank you!",
        }}
      />
    )
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/api/settings/logo?v=abc"
    )
    expect(
      screen.getByRole("region", { name: "Payment details" })
    ).toHaveTextContent("QNB 1234")
    expect(
      screen.getByRole("region", { name: "Return policy" })
    ).toHaveTextContent("7-day returns")
    expect(screen.getByText("Thank you!")).toBeInTheDocument()
    expect(
      screen.getByText(
        /preview the current Invoices & quotes settings; they are locked in when the quote is sent/
      )
    ).toBeInTheDocument()
  })
})

describe("DraftLookPaper", () => {
  const source: DraftLookSource = {
    kind: "quotation",
    number: "KW-QT-00013",
    title: "Office phones refresh",
    shopName: "Khanect shop",
    customer: { name: "Rayyan Office Supply" },
    lines: [rows[0]],
    total: "20.00",
    validUntilLabel: "11 Jan 2027",
    terms: "Goods sold are not returnable after 14 days.",
    reference: "PO-7",
    paymentTermsDays: 30,
  }

  it("draws a quote draft on the new paper with its look, signature and terms", () => {
    render(
      <DraftLookPaper
        source={source}
        appearance={{
          ...DEFAULT_DOCUMENT_APPEARANCE,
          layout: "ledger",
          accent: "#b03060",
          spacing: "tight",
        }}
      />
    )
    const paper = screen.getByRole("article", { name: "Draft quote preview" })
    expect(paper).toHaveAttribute("data-template", "2")
    expect(paper).toHaveAttribute("data-layout", "ledger")
    expect(paper).toHaveAttribute("data-doc-accent", "rose")
    expect(paper).toHaveAttribute("data-spacing", "tight")
    expect(
      within(paper).getByRole("heading", { level: 2, name: "Quote" })
    ).toBeInTheDocument()
    expect(within(paper).getByText("Office phones refresh")).toBeInTheDocument()
    expect(within(paper).getByText("KW-QT-00013")).toBeInTheDocument()
    expect(
      within(paper).getByText(/Payment terms: 30 days\./)
    ).toBeInTheDocument()
    expect(within(paper).getByText("PO-7")).toBeInTheDocument()
    expect(
      within(paper).getByText("QAR 20.00, valid until 11 Jan 2027")
    ).toBeInTheDocument()
    expect(
      within(paper).getByText(/^Goods sold are not returnable after 14 days\./)
    ).toBeInTheDocument()
    expect(within(paper).getByText("Accepted by")).toBeInTheDocument()
    expect(within(paper).getByText("For Khanect shop")).toBeInTheDocument()
  })

  it("puts the fields on the paper while editing and follows the show switches", () => {
    render(
      <DraftLookPaper
        source={{ ...source, total: null }}
        appearance={{
          ...DEFAULT_DOCUMENT_APPEARANCE,
          show_terms: false,
          show_logo: false,
        }}
        editing
        titleField={<input aria-label="Title" />}
        billToField={<input aria-label="Prepared for" />}
        items={<p>Line editor</p>}
        termsField={<textarea aria-label="Terms" />}
      />
    )
    const paper = screen.getByRole("article", {
      name: "Draft quote, edited on the paper",
    })
    expect(paper).toHaveAttribute("data-editing")
    expect(
      within(paper).getByRole("textbox", { name: "Title" })
    ).toBeInTheDocument()
    expect(
      within(paper).getByRole("textbox", { name: "Prepared for" })
    ).toBeInTheDocument()
    expect(within(paper).getByText("Line editor")).toBeInTheDocument()
    // Terms off: neither the text nor its field is on the paper.
    expect(within(paper).queryByRole("textbox", { name: "Terms" })).toBeNull()
    // No total until every line has an amount; no signature while editing.
    expect(within(paper).getByText("—")).toBeInTheDocument()
    expect(within(paper).queryByText("Accepted by")).toBeNull()
    expect(within(paper).queryByText("K")).toBeNull()
  })
})
