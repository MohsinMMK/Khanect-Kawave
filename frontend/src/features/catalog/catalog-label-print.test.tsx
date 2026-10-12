import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { Product, Variant } from "@/lib/types"

import { CatalogLabelPrint } from "./catalog-label-print"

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

afterEach(() => vi.restoreAllMocks())

describe("CatalogLabelPrint", () => {
  it("preserves a leading-zero barcode and prints the selected quantity and layout", async () => {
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
    await user.click(
      await screen.findByRole("option", { name: "One label per page" })
    )
    expect(document.querySelector(".catalog-label-print-root")).toHaveAttribute(
      "data-layout",
      "single"
    )
    expect(printRoot?.previousElementSibling?.textContent).toBe(
      "@page { size: 50mm 30mm; margin: 0; }"
    )
    expect(within(dialog).getByLabelText("Columns")).toBeDisabled()

    await user.click(
      within(dialog).getByRole("button", { name: "Print 3 labels" })
    )
    await waitFor(() => expect(print).toHaveBeenCalledOnce())
    unmount()
    expect(document.querySelector(".catalog-label-print-root")).toBeNull()
  })

  it("prints every item of a batch in one run with its own count", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined)
    const black = variant({ base_selling_price: "45.00" })
    const clear = variant({
      id: "variant-2",
      sku: "CASE-CLR",
      barcode: null,
      name: "Clear",
    })
    const user = userEvent.setup()
    render(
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
  })

  it("names the batch item whose label does not fit", async () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.closest('[data-label-item$="Clear"]') ? 500 : 10
      }
    )
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(10)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100)
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(100)
    const black = variant()
    const clear = variant({ id: "variant-2", sku: "CASE-CLR", name: "Clear" })
    render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[black, clear]}
        items={[
          { variantId: black.id, quantity: 1 },
          { variantId: clear.id, quantity: 1 },
        ]}
      />
    )
    const dialog = screen.getByRole("dialog", { name: "Print labels" })
    expect(
      await within(dialog).findByText(
        `The name, price or item code of ${product.name} · Clear does not fit at this label size. Increase the label width or height, or leave the price off.`
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole("button", { name: "Print 2 labels" })
    ).toBeDisabled()
    expect(document.querySelector(".catalog-label-print-root")).toBeNull()
  })

  it("prints identity and item code when the selected variant has no barcode", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined)
    const withoutBarcode = variant({
      id: "variant-no-barcode",
      barcode: null,
      name: "Blue",
    })
    render(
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
  })

  it("blocks quantities outside the supported print-run bounds", async () => {
    const selectedVariant = variant()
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
    const quantity = within(dialog).getByLabelText("Quantity")

    await user.clear(quantity)
    await user.type(quantity, "0")
    expect(
      within(dialog).getByText("Label quantity must be from 1 to 100")
    ).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: /Print/ })).toBeDisabled()
    expect(document.querySelector(".catalog-label-print-root")).toBeNull()

    await user.clear(quantity)
    await user.type(quantity, "101")
    expect(
      within(dialog).getByText("Label quantity must be from 1 to 100")
    ).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: /Print/ })).toBeDisabled()
  })

  it("explains unsupported stored barcode characters and permits identity-only printing", async () => {
    const unsupported = variant({ barcode: "باركود-١٢٣", name: "Arabic" })
    render(
      <CatalogLabelPrint
        open
        onOpenChange={() => undefined}
        products={[product]}
        variants={[unsupported]}
      />
    )
    const user = await selectVariant(
      `${product.name} · ${unsupported.name} · ${unsupported.sku}`
    )
    const dialog = screen.getByRole("dialog", {
      name: "Product label preview",
    })

    expect(
      within(dialog).getByText(/can't be printed on a label/)
    ).toBeInTheDocument()
    const printButton = within(dialog).getByRole("button", { name: /Print/ })
    expect(printButton).toBeDisabled()

    await user.click(
      within(dialog).getByRole("checkbox", {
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

  it("blocks a minimum-size identity label when required copy is clipped", async () => {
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

    expect(
      await within(dialog).findByText(
        "The product name, price or item code does not fit at this label size. Increase the label width or height, or leave the price off."
      )
    ).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: /Print/ })).toBeDisabled()
    expect(document.querySelector(".catalog-label-print-root")).toBeNull()
  })

  it("permits long identity copy at the maximum dimensions when measurements fit", async () => {
    const selectedVariant = variant({
      barcode: null,
      sku: "QA-PHONE-128GB-EXTENDED-STOCK-KEEPING-UNIT",
    })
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
    await user.type(width, "120")
    await user.clear(height)
    await user.type(height, "80")

    await waitForPrintReady(dialog)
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
})
