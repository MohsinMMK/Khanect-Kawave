import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"
import {
  fetchCatalogBaseUnits,
  fetchProductTrims,
  updateVariant,
} from "@/lib/api"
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

function renderEditor() {
  const onClose = vi.fn()
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <VariantEditSheet variant={variant} onClose={onClose} />
    </QueryClientProvider>
  )
  return onClose
}

describe("VariantEditSheet", () => {
  it("saves the generated color/storage name and preserves barcode zeros and tracking", async () => {
    const user = userEvent.setup()
    const onClose = renderEditor()
    await user.clear(await screen.findByRole("textbox", { name: "Color" }))
    await user.type(screen.getByRole("textbox", { name: "Color" }), "Blue")
    await user.clear(screen.getByRole("textbox", { name: "Storage" }))
    await user.type(screen.getByRole("textbox", { name: "Storage" }), "256")
    await user.click(screen.getByRole("button", { name: "Save item" }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(updateVariant).toHaveBeenCalledWith(
      "option-1",
      expect.objectContaining({
        name: "256 GB · Blue",
        barcode: "00123456",
        tracking_mode: "serialized",
        required_identifier_kind: "imei",
      })
    )
  })

  it("blocks invalid capacities without calling the API", async () => {
    const user = userEvent.setup()
    renderEditor()
    await user.clear(await screen.findByRole("textbox", { name: "Storage" }))
    await user.type(screen.getByRole("textbox", { name: "Storage" }), "-1")
    expect(screen.getByRole("button", { name: "Save item" })).toBeDisabled()
    expect(screen.getByRole("textbox", { name: "Storage" })).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(updateVariant).not.toHaveBeenCalled()
  })

  it("keeps edits visible when the server rejects an identifier conflict", async () => {
    vi.mocked(updateVariant).mockRejectedValue(
      new Error("Barcode already belongs to another variant")
    )
    const user = userEvent.setup()
    const onClose = renderEditor()
    await user.type(
      await screen.findByRole("textbox", { name: "Product code" }),
      "-EDIT"
    )
    await user.click(screen.getByRole("button", { name: "Save item" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Barcode already belongs to another variant"
    )
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole("textbox", { name: "Product code" })).toHaveValue(
      "PHONE-BLACK-128-EDIT"
    )
  })

  it("protects unsaved changes when returning to the profile", async () => {
    const user = userEvent.setup()
    const onClose = renderEditor()
    await user.type(
      await screen.findByRole("textbox", { name: "Product code" }),
      "-EDIT"
    )
    await user.click(screen.getByRole("button", { name: "Back to profile" }))
    expect(
      await screen.findByText("Discard unsaved changes?")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByRole("textbox", { name: "Product code" })).toHaveValue(
      "PHONE-BLACK-128-EDIT"
    )
    expect(onClose).not.toHaveBeenCalled()
  })
})
