import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { sessionRuntime } from "@/lib/session-runtime"
import type { LabelPrinter, Product, Variant } from "@/lib/types"

import { CatalogLabelPrint, CatalogLabelSample } from "./catalog-label-print"

const product: Product = {
  id: "product-1",
  name: "Extra long premium protective phone case with reinforced corners",
  brand: "Khanect Gear",
  category_id: null,
  category_name: null,
  attributes: [],
  notes: "",
  is_active: true,
}

function variant(overrides: Partial<Variant> = {}): Variant {
  return {
    id: "variant-1",
    product_id: product.id,
    sku: "CASE-BLK",
    barcode: "0012345678906",
    name: "Black",
    tracking_mode: "quantity",
    condition_default: "new",
    required_identifier_kind: null,
    base_selling_price: null,
    trim_id: null,
    trim_name: null,
    is_active: true,
    ...overrides,
  }
}

async function selectVariant(name: string) {
  const user = userEvent.setup()
  await user.click(screen.getByRole("combobox", { name: "Item" }))
  await user.click(await screen.findByRole("option", { name }))
  return user
}

async function waitForPrintReady(dialog: HTMLElement) {
  await waitFor(() =>
    expect(within(dialog).getByRole("button", { name: /Print/ })).toBeEnabled()
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe("CatalogLabelPrint", () => {
  it("preserves a leading-zero barcode, bounds the quantity and prints the selected quantity and layout", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined)
    const selectedVariant = variant()
    const { unmount } = render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[selectedVariant]}
      />
    )
    const optionName = `${product.name} · ${selectedVariant.name} · ${selectedVariant.sku}`
    const user = await selectVariant(optionName)
    const dialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })

    expect(within(dialog).getByText(product.name)).toBeInTheDocument()
    expect(within(dialog).getByText("0012345678906")).toBeInTheDocument()
    expect(
      within(dialog).getByRole("img", {
        name: "Barcode 0012345678906",
      })
    ).toBeInTheDocument()

    const quantity = within(dialog).getByLabelText("Quantity")
    for (const outOfBounds of ["0", "101"]) {
      await user.clear(quantity)
      await user.type(quantity, outOfBounds)
      expect(
        within(dialog).getByText("Label quantity must be from 1 to 100")
      ).toBeInTheDocument()
      expect(
        within(dialog).getByRole("button", { name: /Print/ })
      ).toBeDisabled()
      expect(document.querySelector(".catalog-label-print-root")).toBeNull()
    }

    await user.clear(quantity)
    await user.type(quantity, "3")
    const width = within(dialog).getByLabelText("Width mm")
    await user.clear(width)
    await user.type(width, "50")
    const height = within(dialog).getByLabelText("Height mm")
    await user.clear(height)
    await user.type(height, "30")
    const columns = within(dialog).getByLabelText("Columns")
    await user.clear(columns)
    await user.type(columns, "2")

    await waitForPrintReady(dialog)
    const printRoot = await waitFor(() => {
      const root = document.querySelector<HTMLElement>(
        ".catalog-label-print-root"
      )
      expect(root).not.toBeNull()
      return root
    })
    expect(printRoot).toHaveAttribute("data-layout", "sheet")
    expect(printRoot).toHaveAttribute("data-label-width", "50mm")
    expect(printRoot).toHaveAttribute("data-label-height", "30mm")
    expect(printRoot?.style.getPropertyValue("--catalog-label-width")).toBe(
      "50mm"
    )
    expect(printRoot?.previousElementSibling?.textContent).toBe(
      "@page { size: auto; margin: 4mm; }"
    )
    expect(printRoot?.querySelectorAll(".catalog-product-label")).toHaveLength(
      3
    )
    expect(printRoot).toHaveTextContent("0012345678906")

    await user.click(within(dialog).getByRole("combobox", { name: "Layout" }))
    await user.click(await screen.findByRole("option", { name: "Label roll" }))
    expect(document.querySelector(".catalog-label-print-root")).toHaveAttribute(
      "data-layout",
      "roll"
    )
    // A roll starts one label across; its page is one row.
    const across = within(dialog).getByLabelText("Across")
    expect(across).toHaveValue("1")
    expect(printRoot?.previousElementSibling?.textContent).toBe(
      "@page { size: 50mm 30mm; margin: 0; }"
    )
    expect(
      printRoot?.querySelectorAll(".catalog-label-print-row")
    ).toHaveLength(3)

    // A row wider than a roll printer prints is refused.
    await user.clear(across)
    await user.type(across, "3")
    expect(
      within(dialog).getByText(
        "A row of 3 labels is 156 mm wide. A roll prints at most 120 mm."
      )
    ).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: /Print/ })).toBeDisabled()

    await user.clear(across)
    await user.type(across, "2")
    await waitForPrintReady(dialog)
    const rollRoot = document.querySelector(".catalog-label-print-root")
    expect(rollRoot?.previousElementSibling?.textContent).toBe(
      "@page { size: 103mm 30mm; margin: 0; }"
    )
    const rows = rollRoot?.querySelectorAll(".catalog-label-print-row")
    expect(rows).toHaveLength(2)
    expect(rows?.[0]?.querySelectorAll(".catalog-product-label")).toHaveLength(
      2
    )
    expect(rows?.[1]?.querySelectorAll(".catalog-product-label")).toHaveLength(
      1
    )

    await user.click(
      within(dialog).getByRole("button", { name: "Print 3 labels" })
    )
    await waitFor(() => expect(print).toHaveBeenCalledOnce())
    unmount()
    expect(document.querySelector(".catalog-label-print-root")).toBeNull()
  })

  it("prints every item of a batch in one run with its own count and names one that does not fit", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined)
    const black = variant({ base_selling_price: "45.00" })
    const clear = variant({
      id: "variant-2",
      sku: "CASE-CLR",
      barcode: null,
      name: "Clear",
    })
    const user = userEvent.setup()
    const { unmount } = render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[black, clear]}
        items={[
          { variantId: black.id, quantity: 2 },
          { variantId: clear.id, quantity: 1 },
          { variantId: black.id, quantity: 1 },
          { variantId: "variant-gone", quantity: 4 },
        ]}
      />
    )
    const dialog = screen.getByRole("dialog", { name: "Print labels" })
    const blackCount = within(dialog).getByLabelText(`${product.name} · Black`)
    const clearCount = within(dialog).getByLabelText(`${product.name} · Clear`)
    expect(blackCount).toHaveValue("3")
    expect(clearCount).toHaveValue("1")
    expect(
      within(dialog).getByRole("checkbox", { name: "Include price" })
    ).toBeChecked()
    expect(
      within(dialog).getByRole("checkbox", { name: "Include stored barcode" })
    ).toBeChecked()

    await waitForPrintReady(dialog)
    const printRoot = document.querySelector<HTMLElement>(
      ".catalog-label-print-root"
    )
    const labels = printRoot?.querySelectorAll(".catalog-product-label") ?? []
    expect(labels).toHaveLength(4)
    expect(labels[0]).toHaveTextContent("QAR 45.00")
    expect(labels[3]).toHaveTextContent("Item code CASE-CLR")
    expect(labels[3]).not.toHaveTextContent("QAR")

    await user.clear(clearCount)
    await user.type(clearCount, "0")
    await waitFor(() =>
      expect(
        document.querySelectorAll(
          ".catalog-label-print-root .catalog-product-label"
        )
      ).toHaveLength(3)
    )
    await user.clear(blackCount)
    await user.type(blackCount, "0")
    expect(
      within(dialog).getByText("Enter at least one label.")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole("button", { name: "Print labels" })
    ).toBeDisabled()

    await user.clear(blackCount)
    await user.type(blackCount, "101")
    expect(
      within(dialog).getByText(
        `Labels for ${product.name} · Black must be from 0 to 100`
      )
    ).toBeInTheDocument()
    await user.clear(blackCount)
    await user.type(blackCount, "2")
    await waitForPrintReady(dialog)
    await user.click(
      within(dialog).getByRole("button", { name: "Print 2 labels" })
    )
    await waitFor(() => expect(print).toHaveBeenCalledOnce())
    unmount()

    // A batch item whose copy does not fit is named and blocks the run.
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.closest('[data-label-item$="Clear"]') ? 500 : 10
      }
    )
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(10)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100)
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(100)
    const fitting = variant()
    const clipped = variant({ id: "variant-2", sku: "CASE-CLR", name: "Clear" })
    render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[fitting, clipped]}
        items={[
          { variantId: fitting.id, quantity: 1 },
          { variantId: clipped.id, quantity: 1 },
        ]}
      />
    )
    const clippedDialog = screen.getByRole("dialog", { name: "Print labels" })
    expect(
      await within(clippedDialog).findByText(
        `The name, price or item code of ${product.name} · Clear does not fit at this label size. Increase the label width or height, or leave the price or barcode off.`
      )
    ).toBeInTheDocument()
    expect(
      within(clippedDialog).getByRole("button", { name: "Print 2 labels" })
    ).toBeDisabled()
    expect(document.querySelector(".catalog-label-print-root")).toBeNull()
  })

  it("prints identity and item code without a barcode and explains unsupported barcode characters", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined)
    const withoutBarcode = variant({
      id: "variant-no-barcode",
      barcode: null,
      name: "Blue",
    })
    const { unmount } = render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[withoutBarcode]}
      />
    )
    const user = await selectVariant(
      `${product.name} · ${withoutBarcode.name} · ${withoutBarcode.sku}`
    )
    const dialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })

    expect(
      within(dialog).getByText(
        "This item has no barcode. The label will show the name and item code only."
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole("checkbox", {
        name: "Include stored barcode",
      })
    ).toHaveAttribute("aria-disabled", "true")
    await waitForPrintReady(dialog)
    expect(
      document.querySelector(".catalog-label-print-root [role='img']")
    ).toBeNull()
    await user.click(
      within(dialog).getByRole("button", { name: "Print 1 label" })
    )
    await waitFor(() => expect(print).toHaveBeenCalledOnce())
    unmount()

    // An unsupported stored barcode blocks printing until it is left off.
    const unsupported = variant({ barcode: "باركود-١٢٣", name: "Arabic" })
    render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[unsupported]}
      />
    )
    const unsupportedUser = await selectVariant(
      `${product.name} · ${unsupported.name} · ${unsupported.sku}`
    )
    const unsupportedDialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })

    expect(
      within(unsupportedDialog).getByText(/can't be printed on a label/)
    ).toBeInTheDocument()
    const printButton = within(unsupportedDialog).getByRole("button", {
      name: /Print/,
    })
    expect(printButton).toBeDisabled()

    await unsupportedUser.click(
      within(unsupportedDialog).getByRole("checkbox", {
        name: "Include stored barcode",
      })
    )
    await waitFor(() => expect(printButton).toBeEnabled())
    expect(
      document.querySelector(".catalog-label-print-root [role='img']")
    ).toBeNull()
  })

  it("renders the preview from the same physical millimetre geometry as print", async () => {
    const selectedVariant = variant({ barcode: null })
    render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[selectedVariant]}
      />
    )
    const user = await selectVariant(
      `${product.name} · ${selectedVariant.name} · ${selectedVariant.sku}`
    )
    const dialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })
    const width = within(dialog).getByLabelText("Width mm")
    const height = within(dialog).getByLabelText("Height mm")
    await user.clear(width)
    await user.type(width, "25")
    await user.clear(height)
    await user.type(height, "20")

    const previewLabel = dialog.querySelector<HTMLElement>(
      ".catalog-label-preview-physical .catalog-product-label"
    )
    expect(previewLabel?.style.getPropertyValue("--catalog-label-width")).toBe(
      "25mm"
    )
    expect(previewLabel?.style.getPropertyValue("--catalog-label-height")).toBe(
      "20mm"
    )
    expect(
      previewLabel?.parentElement?.style.getPropertyValue(
        "--catalog-preview-scale"
      )
    ).not.toBe("")
    expect(
      previewLabel?.parentElement?.parentElement?.style.getPropertyValue(
        "--catalog-preview-frame-width"
      )
    ).toMatch(/px$/)
    expect(
      dialog.querySelector("[style*='aspect-ratio']")
    ).not.toBeInTheDocument()
  })

  it("blocks a clipped minimum-size identity label and permits long copy at the maximum dimensions", async () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.classList.contains("catalog-product-label-copy") ? 55 : 100
      }
    )
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.classList.contains("catalog-product-label-copy") ? 57 : 100
      }
    )
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100)
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(100)

    const selectedVariant = variant({ barcode: null, sku: "QA-PHONE" })
    const { unmount } = render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[selectedVariant]}
      />
    )
    const user = await selectVariant(
      `${product.name} · ${selectedVariant.name} · ${selectedVariant.sku}`
    )
    const dialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })
    const width = within(dialog).getByLabelText("Width mm")
    const height = within(dialog).getByLabelText("Height mm")
    await user.clear(width)
    await user.type(width, "25")
    await user.clear(height)
    await user.type(height, "20")

    expect(
      await within(dialog).findByText(
        "The product name, price or item code does not fit at this label size. Increase the label width or height, or leave the price off."
      )
    ).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: /Print/ })).toBeDisabled()
    expect(document.querySelector(".catalog-label-print-root")).toBeNull()
    unmount()
    vi.restoreAllMocks()

    // With real measurements, long copy fits at the maximum dimensions.
    const longVariant = variant({
      barcode: null,
      sku: "QA-PHONE-128GB-EXTENDED-STOCK-KEEPING-UNIT",
    })
    render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[longVariant]}
      />
    )
    const longUser = await selectVariant(
      `${product.name} · ${longVariant.name} · ${longVariant.sku}`
    )
    const longDialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })
    const longWidth = within(longDialog).getByLabelText("Width mm")
    const longHeight = within(longDialog).getByLabelText("Height mm")
    await longUser.clear(longWidth)
    await longUser.type(longWidth, "120")
    await longUser.clear(longHeight)
    await longUser.type(longHeight, "80")

    await waitForPrintReady(longDialog)
    const printRoot = document.querySelector(".catalog-label-print-root")
    expect(printRoot).toHaveAttribute("data-label-width", "120mm")
    expect(printRoot).toHaveAttribute("data-label-height", "80mm")
  })

  it("applies supported exact label templates and preserves custom dimensions", async () => {
    const selectedVariant = variant({ barcode: null })
    render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[selectedVariant]}
      />
    )
    const user = await selectVariant(
      `${product.name} · ${selectedVariant.name} · ${selectedVariant.sku}`
    )
    const dialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })

    await user.click(
      within(dialog).getByRole("combobox", { name: "Label size" })
    )
    await user.click(
      await screen.findByRole("option", { name: "Wide — 100 × 50 mm" })
    )
    expect(within(dialog).getByLabelText("Width mm")).toHaveValue("100")
    expect(within(dialog).getByLabelText("Height mm")).toHaveValue("50")
    expect(within(dialog).getByLabelText("Columns")).toHaveValue("2")

    await user.clear(within(dialog).getByLabelText("Width mm"))
    await user.type(within(dialog).getByLabelText("Width mm"), "99")
    expect(
      within(dialog).getByRole("combobox", { name: "Label size" })
    ).toHaveTextContent("Custom size")
  })

  it("heads each label with the shop's name, and the brand without one", async () => {
    act(() =>
      sessionRuntime.adopt(
        {
          id: "u1",
          username: "owner",
          role: "owner",
          current_business: { business_id: "shop-1", display_name: "MOBITRON" },
        },
        true
      )
    )
    try {
      render(
        <CatalogLabelPrint
          open
          onOpenChange={() => undefined}
          products={[product]}
          variants={[variant({ base_selling_price: "45.00" })]}
        />
      )
      await selectVariant(`${product.name} · Black · CASE-BLK`)
      const dialog = screen.getByRole("dialog", {
        name: "Product label preview",
      })
      await waitForPrintReady(dialog)
      const heading = () =>
        dialog.querySelector(".catalog-product-label-brand")?.textContent
      expect(heading()).toBe("MOBITRON")

      act(() => sessionRuntime.adopt(null, true))
      expect(heading()).toBe(product.brand)
    } finally {
      act(() => sessionRuntime.adopt(null, true))
    }
  })

  it("prints short labels compactly: no brand, item code and price on one line", async () => {
    const selectedVariant = variant({ base_selling_price: "80.00" })
    render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[selectedVariant]}
      />
    )
    const user = await selectVariant(
      `${product.name} · ${selectedVariant.name} · ${selectedVariant.sku}`
    )
    const dialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })
    const label = () =>
      document.querySelector<HTMLElement>(
        ".catalog-label-print-root .catalog-product-label"
      )

    await waitForPrintReady(dialog)
    expect(label()).not.toHaveAttribute("data-density")
    expect(label()).toHaveTextContent("Khanect Gear")

    await user.clear(within(dialog).getByLabelText("Width mm"))
    await user.type(within(dialog).getByLabelText("Width mm"), "51")
    await user.clear(within(dialog).getByLabelText("Height mm"))
    await user.type(within(dialog).getByLabelText("Height mm"), "19")

    await waitForPrintReady(dialog)
    await waitFor(() =>
      expect(label()).toHaveAttribute("data-density", "compact")
    )
    const compact = label() as HTMLElement
    expect(compact).not.toHaveTextContent("Khanect Gear")
    expect(compact).not.toHaveTextContent("Item code")
    // With a barcode, the variant shares the name line.
    expect(compact.querySelector("h3")).toHaveTextContent(
      `${product.name} · Black`
    )
    const meta = compact.querySelector(".catalog-product-label-meta")
    expect(meta).toHaveTextContent("CASE-BLK")
    expect(meta).toHaveTextContent("80.00")
    expect(compact).not.toHaveAttribute("data-shape")

    // A 13 mm strip puts the barcode beside the copy.
    await user.clear(within(dialog).getByLabelText("Height mm"))
    await user.type(within(dialog).getByLabelText("Height mm"), "13")
    await waitFor(() =>
      expect(
        document.querySelector(
          ".catalog-label-preview-physical .catalog-product-label"
        )
      ).toHaveAttribute("data-shape", "strip")
    )
    await user.clear(within(dialog).getByLabelText("Height mm"))
    await user.type(within(dialog).getByLabelText("Height mm"), "19")
    await waitForPrintReady(dialog)

    await user.click(
      within(dialog).getByRole("checkbox", { name: "Include stored barcode" })
    )
    await waitForPrintReady(dialog)
    await waitFor(() =>
      expect(
        label()?.querySelector("p.catalog-product-label-variant")
      ).toHaveTextContent("Black")
    )
    expect(label()?.querySelector("h3")).toHaveTextContent(
      new RegExp(`^${product.name}$`)
    )
  })

  it("offers the shop's printer rolls first, prints them as a roll and remembers the choice", async () => {
    const selectedVariant = variant({ barcode: null })
    const printers: LabelPrinter[] = [
      {
        id: "printer-1",
        brand: "Xprinter",
        model: "XP-420B",
        print_width_mm: 108,
        rolls: [
          { width_mm: 40, height_mm: 30, gap_mm: 2, across: 1 },
          { width_mm: 32, height_mm: 25, gap_mm: 2, across: 3 },
        ],
        version: 1,
        created_at: "2026-11-12T08:00:00Z",
        updated_at: "2026-11-12T08:00:00Z",
      },
    ]
    const { unmount } = render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[selectedVariant]}
        labelPrinters={printers}
      />
    )
    const user = await selectVariant(
      `${product.name} · ${selectedVariant.name} · ${selectedVariant.sku}`
    )
    const dialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })

    // With nothing remembered, the first roll is the size.
    expect(
      within(dialog).getByRole("combobox", { name: "Label size" })
    ).toHaveTextContent("Xprinter XP-420B · 40 × 30 mm")
    expect(within(dialog).getByLabelText("Across")).toHaveValue("1")

    await user.click(
      within(dialog).getByRole("combobox", { name: "Label size" })
    )
    const options = await screen.findAllByRole("option")
    expect(options[0]).toHaveTextContent("Xprinter XP-420B · 40 × 30 mm")
    await user.click(
      screen.getByRole("option", {
        name: "Xprinter XP-420B · 32 × 25 mm, 3 across",
      })
    )
    expect(within(dialog).getByLabelText("Width mm")).toHaveValue("32")
    expect(within(dialog).getByLabelText("Height mm")).toHaveValue("25")
    expect(within(dialog).getByLabelText("Gap mm")).toHaveValue("2")
    expect(within(dialog).getByLabelText("Across")).toHaveValue("3")
    unmount()

    // The next time, the chosen roll is the size again.
    render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[selectedVariant]}
        labelPrinters={printers}
      />
    )
    expect(
      screen.getByRole("combobox", { name: "Label size" })
    ).toHaveTextContent("Xprinter XP-420B · 32 × 25 mm, 3 across")
    expect(screen.getByLabelText("Across")).toHaveValue("3")
  })

  it("blocks an over-compressed barcode at minimum width and restores printing at maximum width", async () => {
    const selectedVariant = variant({ barcode: "0012345678906" })
    render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[selectedVariant]}
      />
    )
    const user = await selectVariant(
      `${product.name} · ${selectedVariant.name} · ${selectedVariant.sku}`
    )
    const dialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })
    const width = within(dialog).getByLabelText("Width mm")
    const height = within(dialog).getByLabelText("Height mm")
    await user.clear(width)
    await user.type(width, "25")
    await user.clear(height)
    await user.type(height, "80")

    expect(
      await within(dialog).findByText(/too narrow to scan/)
    ).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: /Print/ })).toBeDisabled()
    expect(document.querySelector(".catalog-label-print-root")).toBeNull()

    await user.clear(width)
    await user.type(width, "120")
    await waitForPrintReady(dialog)
    expect(document.querySelector(".catalog-label-print-root")).not.toBeNull()
  })

  it("previews Add item's label at a chosen size", async () => {
    const user = userEvent.setup()
    const { container } = render(
      <CatalogLabelSample
        productName="Galaxy A55 5G"
        brand="Samsung"
        variantName="Black · 12/256 GB"
        sku="GA55-256-BLC"
        barcode="GA55-256-BLC"
        price="1299.00"
      />
    )
    const size = screen.getByRole("combobox", { name: "Label size" })
    expect(size).toHaveTextContent("Standard — 60 × 40 mm")
    const sample = () =>
      container.querySelector<HTMLElement>(
        ".catalog-label-sample [style*='--catalog-label-width']"
      )
    expect(sample()?.style.getPropertyValue("--catalog-label-width")).toBe(
      "60mm"
    )

    await user.click(size)
    await user.click(
      await screen.findByRole("option", { name: "Wide — 100 × 50 mm" })
    )
    expect(size).toHaveTextContent("Wide — 100 × 50 mm")
    expect(sample()?.style.getPropertyValue("--catalog-label-width")).toBe(
      "100mm"
    )
  })
})
