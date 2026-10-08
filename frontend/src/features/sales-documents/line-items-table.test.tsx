import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { DocumentTotals } from "./document-totals"
import { LineItemsTable, type LineItemRow } from "./line-items-table"

const rows: LineItemRow[] = [
  {
    key: "phone",
    kind: "device",
    title: "iPhone 17 Pro",
    identifiers: ["IMEI 356000000000001"],
    quantity: "1",
    unitLabel: null,
    packOptions: [],
    unitPrice: "4200.00",
    amount: "4200.00",
    error: null,
    needsConfirmation: false,
  },
  {
    key: "cable",
    kind: "variant",
    title: "USB-C cable",
    identifiers: ["SKU CABLE-1"],
    quantity: "2",
    unitLabel: "pc",
    packOptions: [{ value: "box", label: "Box (10 pc)" }],
    packValue: "",
    unitPrice: "abc",
    amount: null,
    error: "Enter a QAR price with no more than 2 decimal places",
    needsConfirmation: true,
  },
]

describe("LineItemsTable", () => {
  it("renders identities, LTR-isolated identifiers and amounts", () => {
    const { container } = render(<LineItemsTable rows={rows} />)
    const table = screen.getByRole("table", { name: "Line items" })
    expect(within(table).getByText("iPhone 17 Pro")).toBeInTheDocument()
    const imei = within(table).getByText("IMEI 356000000000001")
    expect(imei.tagName).toBe("BDI")
    expect(imei).toHaveAttribute("dir", "ltr")
    expect(within(table).getAllByText("—")).toHaveLength(2)
    expect(
      container.querySelector('[data-slot="line-items-table"]')
    ).toHaveClass("@container")
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
  })

  it("edits quantity and price, confirms prices and removes lines", async () => {
    const user = userEvent.setup()
    const handlers = {
      onQuantityChange: vi.fn(),
      onUnitPriceChange: vi.fn(),
      onConfirmPrice: vi.fn(),
      onRemove: vi.fn(),
      onPackChange: vi.fn(),
    }
    render(<LineItemsTable rows={rows} {...handlers} />)
    const quantities = screen.getAllByLabelText("Quantity")
    expect(quantities[0].tagName).toBe("OUTPUT")
    await user.type(quantities[1], "5")
    expect(handlers.onQuantityChange).toHaveBeenLastCalledWith("cable", "25")
    const price = screen.getAllByRole("textbox", {
      name: "Unit price (QAR)",
    })[1]
    expect(price).toHaveAttribute("aria-invalid", "true")
    expect(price).toHaveAccessibleDescription(
      "Enter a QAR price with no more than 2 decimal places"
    )
    await user.click(screen.getByRole("button", { name: "Confirm QAR abc" }))
    expect(handlers.onConfirmPrice).toHaveBeenCalledWith("cable")
    await user.click(
      screen.getByRole("button", { name: "Remove iPhone 17 Pro" })
    )
    expect(handlers.onRemove).toHaveBeenCalledWith("phone")
    expect(screen.getByRole("combobox", { name: "Unit" })).toBeInTheDocument()
  })

  it("shows a price read-only for a row that may not be edited", () => {
    render(
      <LineItemsTable
        rows={[{ ...rows[0], priceEditable: false }, rows[1]]}
        onUnitPriceChange={vi.fn()}
      />
    )
    expect(
      screen.getAllByRole("textbox", { name: "Unit price (QAR)" })
    ).toHaveLength(1)
    // The read-only price plus the amount of the same device row.
    expect(screen.getAllByText("QAR 4,200.00")).toHaveLength(2)
  })

  it("shows a first-run placeholder instead of an empty table", () => {
    const { rerender } = render(<LineItemsTable rows={[]} />)
    expect(
      screen.getByRole("heading", { level: 3, name: "No items yet" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Scan a barcode or IMEI, or search by name.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    rerender(<LineItemsTable rows={[]} emptyText="Nothing here" />)
    expect(screen.getByText("Nothing here")).toBeInTheDocument()
  })
})

describe("DocumentTotals", () => {
  it("shows discount only when nonzero and never invents a total", () => {
    const { rerender } = render(
      <DocumentTotals subtotal="100.00" discount="0.00" total="100.00" />
    )
    expect(screen.queryByText("Discount")).not.toBeInTheDocument()
    rerender(
      <DocumentTotals
        subtotal="100.00"
        discount="10.00"
        discountLabel="Promotion"
        total={null}
        pending
      />
    )
    expect(screen.getByText("Promotion")).toBeInTheDocument()
    expect(screen.getByText("—")).toBeInTheDocument()
    expect(screen.getByLabelText("Updating total")).toBeInTheDocument()
  })
})
