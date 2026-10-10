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
  it("displays device quantities as whole numbers without changing editable precision", () => {
    render(
      <LineItemsTable
        rows={[
          { ...rows[0], quantity: "1.0000" },
          { ...rows[1], quantity: "2.1250" },
        ]}
        onQuantityChange={vi.fn()}
      />
    )
    const quantities = screen.getAllByLabelText("Quantity")
    expect(quantities[0]).toHaveTextContent(/^1$/)
    expect(quantities[1]).toHaveValue("2.1250")
  })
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

  it("shows a fixed quantity for a row whose quantity may not be edited", () => {
    const service: LineItemRow = {
      ...rows[0],
      key: "repair",
      kind: "service",
      title: "Screen repair",
      identifiers: [],
    }
    render(
      <LineItemsTable
        rows={[service, { ...service, key: "fixed", quantityEditable: false }]}
        onQuantityChange={vi.fn()}
      />
    )
    const quantities = screen.getAllByLabelText("Quantity")
    // Services keep editable quantity by default (quotes); a fixed row does not.
    expect(quantities[0].tagName).toBe("INPUT")
    expect(quantities[1].tagName).toBe("OUTPUT")
    expect(quantities[1]).toHaveTextContent("1")
  })

  it("names the base unit choice by the base unit while a pack is selected", async () => {
    const user = userEvent.setup()
    render(
      <LineItemsTable
        rows={[
          {
            ...rows[1],
            unitLabel: "box",
            baseUnitLabel: "pc",
            packValue: "box",
          },
        ]}
        onPackChange={vi.fn()}
      />
    )
    await user.click(screen.getByRole("combobox", { name: "Unit" }))
    expect(
      await screen.findByRole("option", { name: "pc" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("option", { name: "Box (10 pc)" })
    ).toBeInTheDocument()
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

describe("LineItemsTable line discounts", () => {
  const discountRow = (
    discount: NonNullable<LineItemRow["discount"]>
  ): LineItemRow => ({
    ...rows[0],
    amount: "3780.00",
    discount,
  })

  it("keeps the discount inside the item cell behind Add discount and moves focus", async () => {
    const user = userEvent.setup()
    const onDiscountChange = vi.fn()
    const { rerender } = render(
      <LineItemsTable
        rows={[
          discountRow({ mode: "amount", value: "", label: null, error: null }),
        ]}
        onDiscountChange={onDiscountChange}
        onRemove={vi.fn()}
      />
    )
    const row = screen.getAllByRole("row")[1]
    // Same cells as before: the discount does not add a grid column.
    expect(within(row).getAllByRole("cell")).toHaveLength(6)
    const add = within(row).getAllByRole("cell")[0].querySelector("button")
    expect(add).toHaveAccessibleName("Add discount to iPhone 17 Pro")
    expect(screen.queryByLabelText(/Line discount/)).not.toBeInTheDocument()

    await user.click(add!)
    const field = screen.getByLabelText("Line discount (QAR)")
    expect(field).toHaveFocus()
    expect(within(row).getAllByRole("cell")[0].contains(field)).toBe(true)
    await user.type(field, "4")
    expect(onDiscountChange).toHaveBeenLastCalledWith("phone", {
      mode: "amount",
      value: "4",
    })
    await user.click(screen.getByRole("button", { name: "Percent" }))
    expect(onDiscountChange).toHaveBeenLastCalledWith("phone", {
      mode: "percent",
      value: "",
    })

    rerender(
      <LineItemsTable
        rows={[
          discountRow({
            mode: "percent",
            value: "10",
            label: "−QAR 420.00 (10%)",
            error: null,
          }),
        ]}
        onDiscountChange={onDiscountChange}
        onRemove={vi.fn()}
      />
    )
    expect(screen.getByLabelText("Line discount (%)")).toHaveValue("10")
    expect(screen.getByText("QAR 3,780.00")).toBeInTheDocument()
    expect(screen.getByText("−QAR 420.00 (10%)")).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: "Remove discount on iPhone 17 Pro" })
    )
    expect(onDiscountChange).toHaveBeenLastCalledWith("phone", {
      mode: "percent",
      value: "",
    })
    rerender(
      <LineItemsTable
        rows={[
          discountRow({ mode: "percent", value: "", label: null, error: null }),
        ]}
        onDiscountChange={onDiscountChange}
        onRemove={vi.fn()}
      />
    )
    expect(
      screen.getByRole("button", { name: "Add discount to iPhone 17 Pro" })
    ).toHaveFocus()
  })

  it("associates a discount error with its field", () => {
    render(
      <LineItemsTable
        rows={[
          discountRow({
            mode: "amount",
            value: "5000",
            label: null,
            error:
              "The discount cannot be more than the line amount (QAR 4200.00).",
          }),
        ]}
        onDiscountChange={vi.fn()}
      />
    )
    const field = screen.getByLabelText("Line discount (QAR)")
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(field).toHaveAccessibleDescription(
      "The discount cannot be more than the line amount (QAR 4200.00)."
    )
  })
})

describe("DocumentTotals", () => {
  it("lists line discounts above the document discount", () => {
    render(
      <DocumentTotals
        subtotal="100.00"
        lineDiscounts="10.00"
        discount="5.00"
        discountLabel="Document discount"
        total="85.00"
      />
    )
    const totals = screen.getByRole("region", { name: "Document totals" })
    expect(within(totals).getByText("Line discounts")).toBeInTheDocument()
    expect(within(totals).getByText("QAR 10.00")).toBeInTheDocument()
    expect(within(totals).getByText("Document discount")).toBeInTheDocument()
    expect(within(totals).getByText("QAR 85.00")).toBeInTheDocument()
  })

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
