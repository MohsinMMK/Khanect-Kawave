import { render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { DraftDocumentPaper } from "./draft-document-paper"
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
    const { container } = render(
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
    const preview = screen.getByRole("region", { name: "Invoice preview" })
    expect(preview).toHaveClass("print:hidden")
    expect(container.querySelector("h1")).toBeNull()
    expect(container.querySelector("svg")).toBeNull()
    expect(
      screen.getByRole("heading", { level: 2, name: "Kawave shop" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { level: 3, name: "Invoice" })
    ).toBeInTheDocument()
    expect(screen.getByText("Draft — not issued")).toBeInTheDocument()
    expect(screen.getByText("Number assigned when posted")).toBeInTheDocument()
    expect(screen.getByText("Noor Trading")).toBeInTheDocument()
    expect(screen.getByText("PO-77")).toBeInTheDocument()
    expect(screen.getByText("14 days")).toBeInTheDocument()
    expect(screen.getByText("Deliver Thursday")).toBeInTheDocument()
    const table = screen.getByRole("table", { name: "Invoice items" })
    expect(within(table).getByText("USB-C cable")).toBeInTheDocument()
    expect(within(table).getByText("—")).toBeInTheDocument()
    expect(screen.getByText("Discount")).toBeInTheDocument()
  })

  it("shows a walk-in quotation and withholds incomplete totals", () => {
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
    expect(screen.getByText("Number assigned when issued")).toBeInTheDocument()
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

  it("scales the fixed-width paper down to the pane, never up", () => {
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
  })

  it("keeps full size when the pane is wider than the paper", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(2000)
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(794)
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1122)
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
  })
})
