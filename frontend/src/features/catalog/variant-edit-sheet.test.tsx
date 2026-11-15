import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"
import {
  fetchCatalogBaseUnits,
  fetchProductTrims,
  updateVariant,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import type { Variant } from "@/lib/types"
import { VariantEditSheet } from "./variant-edit-sheet"

vi.mock("@/lib/api", () => ({
  fetchCatalogBaseUnits: vi.fn(),
  fetchProductTrims: vi.fn(),
  updateVariant: vi.fn(),
}))

const variant: Variant = {
  id: "option-1",
  product_id: "phone-1",
  sku: "PHONE-BLACK-128",
  barcode: "00123456",
  name: "128 GB · Black",
  tracking_mode: "serialized",
  required_identifier_kind: "imei",
  condition_default: "new",
  base_selling_price: null,
  trim_id: null,
  trim_name: null,
  is_active: true,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(fetchCatalogBaseUnits).mockResolvedValue([])
  vi.mocked(fetchProductTrims).mockResolvedValue([])
  vi.mocked(updateVariant).mockResolvedValue(variant)
})

function renderEditor(shown: Variant = variant) {
  const onClose = vi.fn()
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <VariantEditSheet variant={shown} onClose={onClose} />
    </QueryClientProvider>
  )
  return onClose
}

describe("VariantEditSheet", () => {
  it("saves only the generated color/storage name, leaving barcode and tracking as saved", async () => {
    const user = userEvent.setup()
    const onClose = renderEditor()
    await user.clear(await screen.findByRole("textbox", { name: "Color" }))
    await user.type(screen.getByRole("textbox", { name: "Color" }), "Blue")
    await user.click(screen.getByLabelText("Storage"))
    await user.click(await screen.findByRole("option", { name: "256 GB" }))
    await user.click(screen.getByRole("button", { name: "Save item" }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    // Only the changed field is sent; the server keeps the rest.
    expect(updateVariant).toHaveBeenCalledWith("option-1", {
      name: "Blue · 256 GB",
    })
  })

  it("offers the usual sizes in order and keeps an older size as a choice", async () => {
    const user = userEvent.setup()
    const onClose = renderEditor({ ...variant, name: "6 GB · Black" })
    const storage = await screen.findByLabelText("Storage")
    expect(storage).toHaveTextContent("6 GB")
    // Nothing changed yet, so the name is saved exactly as it was.
    expect(screen.getByRole("button", { name: "Save item" })).toBeDisabled()
    await user.click(storage)
    const options = (await screen.findAllByRole("option")).map(
      (option) => option.textContent
    )
    expect(options).toEqual([
      "No storage",
      "6 GB",
      "8 GB",
      "16 GB",
      "32 GB",
      "64 GB",
      "128 GB",
      "256 GB",
      "512 GB",
      "1 TB",
      "2 TB",
      "4 TB",
    ])
    await user.click(screen.getByRole("option", { name: "1 TB" }))
    await user.click(screen.getByRole("button", { name: "Save item" }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(updateVariant).toHaveBeenCalledWith(
      "option-1",
      expect.objectContaining({ name: "Black · 1 TB" })
    )
  })

  it("keeps a name typed by hand when Color changes", async () => {
    const user = userEvent.setup()
    renderEditor({ ...variant, name: "Pro Max Midnight" })
    await user.type(
      await screen.findByRole("textbox", { name: "Color" }),
      "Midnight"
    )
    expect(screen.getByRole("textbox", { name: "Item name" })).toHaveValue(
      "Pro Max Midnight"
    )
    // A cleared name follows Color and Storage again.
    await user.clear(screen.getByRole("textbox", { name: "Item name" }))
    await user.type(screen.getByRole("textbox", { name: "Color" }), "s")
    expect(screen.getByRole("textbox", { name: "Item name" })).toHaveValue(
      "Midnights"
    )
  })

  it("keeps edits visible on an identifier conflict", async () => {
    const user = userEvent.setup()
    cleanup()
    vi.mocked(updateVariant).mockRejectedValue(
      new Error("Barcode already belongs to another variant")
    )
    const onClose = renderEditor()
    await user.type(
      await screen.findByRole("textbox", { name: "Item code" }),
      "-EDIT"
    )
    await user.click(screen.getByRole("button", { name: "Save item" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Barcode already belongs to another variant"
    )
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole("textbox", { name: "Item code" })).toHaveValue(
      "PHONE-BLACK-128-EDIT"
    )
  })

  it("says to clear the stock first when the server refuses to archive an item with stock", async () => {
    const user = userEvent.setup()
    vi.mocked(updateVariant).mockRejectedValue(
      new ApiRequestError("validation failed", 400, "validation_failed", {
        fieldErrors: { is_active: "has_stock" },
      })
    )
    const onClose = renderEditor()
    await user.click(
      await screen.findByRole("checkbox", { name: "Available in Catalog" })
    )
    await user.click(screen.getByRole("button", { name: "Save item" }))
    expect(updateVariant).toHaveBeenCalledWith("option-1", {
      is_active: false,
    })
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This item still has stock. Sell it, move it or correct its stock to zero before you archive it."
    )
    expect(onClose).not.toHaveBeenCalled()
  })
})
