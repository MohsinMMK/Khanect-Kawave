import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import {
  fetchDevices,
  fetchProducts,
  fetchServices,
  fetchVariantByBarcode,
  fetchVariants,
  resolvePrice,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import type {
  DeviceView,
  Product,
  ResolvedPrice,
  SellService,
  Variant,
} from "@/lib/types"
import { ItemSearchField } from "./item-search-field"
import { catalogItemTitle, itemSuggestions } from "./use-item-lookup"

vi.mock("@/lib/api", () => ({
  fetchDevices: vi.fn(),
  fetchProducts: vi.fn(),
  fetchServices: vi.fn(),
  fetchVariantByBarcode: vi.fn(),
  fetchVariants: vi.fn(),
  resolvePrice: vi.fn(),
}))

const price: ResolvedPrice = {
  price: "25.00",
  source_type: "base",
  source_label: "Base price",
  price_group_id: null,
}

const cable = {
  id: "cable",
  sku: "CABLE-1",
  barcode: "6291000000001",
  name: "USB-C cable",
  tracking_mode: "quantity",
  base_unit_symbol: "pc",
  is_active: true,
} as Variant
const charger = {
  ...cable,
  id: "charger",
  sku: "CHG-1",
  barcode: null,
  name: "USB-C charger",
} as Variant
const phone = {
  ...cable,
  id: "phone",
  sku: "PHONE-1",
  barcode: null,
  name: "Phone 17",
  tracking_mode: "serialized",
} as Variant
const iphoneCase = {
  ...cable,
  id: "case-white",
  product_id: "product-case",
  sku: "CASE-W",
  barcode: null,
  name: "White",
} as Variant
const caseProduct = { id: "product-case", name: "iPhone case" } as Product
const fitting: SellService = {
  id: "fit",
  name: "Screen fitting",
  is_active: true,
}

const device: DeviceView = {
  id: "device-1",
  variant_id: "phone",
  condition_at_acquisition: "new",
  status: "available",
  acquisition_cost: null,
  current_cost: null,
  notes: "",
  identifiers: [
    {
      id: "i1",
      identifier_type: "imei",
      value: "356000000000001",
      manufacturer_scope: null,
    },
  ],
  warranties: [],
}

beforeEach(() => {
  vi.mocked(fetchVariants).mockResolvedValue([cable, charger, phone])
  vi.mocked(fetchServices).mockResolvedValue([fitting] as never)
  vi.mocked(fetchProducts).mockResolvedValue([caseProduct])
  vi.mocked(resolvePrice).mockResolvedValue(price)
  vi.mocked(fetchDevices).mockResolvedValue([])
  vi.mocked(fetchVariantByBarcode).mockRejectedValue(
    new ApiRequestError("Not found", 404, "not_found")
  )
})
afterEach(() => vi.resetAllMocks())

function renderField(onResolved = vi.fn(), existingDeviceIds: string[] = []) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ItemSearchField
        onResolved={onResolved}
        customerId="customer-1"
        existingDeviceIds={existingDeviceIds}
      />
    </QueryClientProvider>
  )
  return {
    onResolved,
    input: screen.getByRole("combobox", { name: "Add item" }),
  }
}

describe("itemSuggestions", () => {
  it("matches active quantity items and services by name, SKU or barcode", () => {
    expect(
      itemSuggestions("usb", [cable, charger, phone], [fitting]).map(
        (item) => item.value
      )
    ).toEqual(["variant:cable", "variant:charger"])
    expect(
      itemSuggestions("629100", [cable], []).map((item) => item.id)
    ).toEqual(["cable"])
    expect(itemSuggestions("phone", [phone], [])).toEqual([])
    expect(itemSuggestions("screen", [], [fitting])[0]).toMatchObject({
      kind: "service",
      detail: "Service",
    })
    expect(itemSuggestions("  ", [cable], [fitting])).toEqual([])
  })

  it("names variants with their product and matches the product name", () => {
    const products = new Map([["product-case", "iPhone case"]])
    expect(
      itemSuggestions("iphone white", [iphoneCase], [], 20, products)
    ).toEqual([
      expect.objectContaining({
        id: "case-white",
        title: "iPhone case · White",
      }),
    ])
    expect(itemSuggestions("iphone", [iphoneCase], [], 20)).toEqual([])
    expect(itemSuggestions("white", [iphoneCase], [], 20)[0].title).toBe(
      "White"
    )
  })
})

describe("catalogItemTitle", () => {
  it("joins product and variant without repeating the product", () => {
    expect(catalogItemTitle("White", "iPhone case")).toBe("iPhone case · White")
    expect(catalogItemTitle("iPhone case Black", "iPhone case")).toBe(
      "iPhone case Black"
    )
    expect(catalogItemTitle("iPhone case", "iPhone Case")).toBe("iPhone Case")
    expect(catalogItemTitle("White", undefined)).toBe("White")
    expect(catalogItemTitle("White", "  ")).toBe("White")
  })
})

describe("ItemSearchField", () => {
  it("adds an exact device by IMEI on Enter with its customer price", async () => {
    vi.mocked(fetchDevices).mockImplementation(async (params) =>
      params?.imei === "356000000000001" ? [device] : []
    )
    const user = userEvent.setup()
    const { onResolved, input } = renderField()
    await waitFor(() => expect(fetchVariants).toHaveBeenCalled())
    await user.type(input, "356000000000001{Enter}")
    await waitFor(() => expect(onResolved).toHaveBeenCalledOnce())
    expect(onResolved.mock.calls[0][0]).toMatchObject({
      kind: "device",
      id: "device-1",
      variantId: "phone",
      identifiers: ["356000000000001"],
      resolvedPrice: price,
    })
    expect(resolvePrice).toHaveBeenCalledWith("variant", "phone", "customer-1")
    expect(input).toHaveValue("")
  })

  it("falls back to a catalog barcode", async () => {
    vi.mocked(fetchVariantByBarcode).mockResolvedValue(cable)
    const user = userEvent.setup()
    const { onResolved, input } = renderField()
    await user.type(input, "6291000000001{Enter}")
    await waitFor(() =>
      expect(onResolved).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "variant", id: "cable" })
      )
    )
  })

  it("reports an unavailable or duplicate device instead of searching", async () => {
    vi.mocked(fetchDevices).mockResolvedValue([device])
    const user = userEvent.setup()
    const { onResolved, input } = renderField(vi.fn(), ["device-1"])
    await user.type(input, "356000000000001{Enter}")
    expect(
      await screen.findByText("Device already in cart")
    ).toBeInTheDocument()
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(fetchVariantByBarcode).not.toHaveBeenCalled()
    expect(onResolved).not.toHaveBeenCalled()
  })

  it("adds a single autocomplete match and asks to choose among several", async () => {
    const user = userEvent.setup()
    const { onResolved, input } = renderField()
    await waitFor(() => expect(fetchServices).toHaveBeenCalled())
    await user.type(input, "usb{Enter}")
    expect(
      await screen.findByText("2 items match. Choose one from the list.")
    ).toBeInTheDocument()
    expect(onResolved).not.toHaveBeenCalled()
    await user.click(
      await screen.findByRole("option", { name: /USB-C charger/ })
    )
    await waitFor(() =>
      expect(onResolved).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "variant", id: "charger" })
      )
    )
    await user.type(input, "fitting{Enter}")
    await waitFor(() =>
      expect(onResolved).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "service", id: "fit" })
      )
    )
  })

  it("suggests and resolves a variant under its product name", async () => {
    vi.mocked(fetchVariants).mockResolvedValue([cable, iphoneCase])
    const user = userEvent.setup()
    const { onResolved, input } = renderField()
    await waitFor(() => expect(fetchProducts).toHaveBeenCalled())
    await user.type(input, "iphone")
    expect(
      await screen.findByRole("option", { name: /iPhone case · White/ })
    ).toBeInTheDocument()
    await user.keyboard("{Enter}")
    await waitFor(() =>
      expect(onResolved).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "variant",
          id: "case-white",
          title: "iPhone case · White",
        })
      )
    )
  })

  it("explains when nothing matches", async () => {
    const user = userEvent.setup()
    const { input } = renderField()
    await user.type(input, "zzz{Enter}")
    expect(await screen.findByText("No item matches “zzz”")).toBeInTheDocument()
  })
})
