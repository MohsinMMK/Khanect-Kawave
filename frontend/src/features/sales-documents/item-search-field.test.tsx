import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import {
  fetchDevicePage,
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

const cameraScan = vi.hoisted(() => ({ code: "" }))

vi.mock("@/features/sell/identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({
    onScan,
    onOpenChange,
  }: {
    onScan: (value: string) => void
    onOpenChange: (open: boolean) => void
  }) => (
    <button
      type="button"
      onClick={() => {
        onScan(cameraScan.code)
        onOpenChange(false)
      }}
    >
      Capture test barcode
    </button>
  ),
}))

vi.mock("@/lib/api", () => ({
  fetchDevicePage: vi.fn(),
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
  barcode: "0012345678001",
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
  product_name: "Phone",
  product_brand: "",
  variant_name: "Black",
  sku: "PHONE-BLK",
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

function phoneUnit(id: string, imei: string, variantId = "phone"): DeviceView {
  return {
    ...device,
    id,
    variant_id: variantId,
    location_name: "Main shop",
    identifiers: [
      {
        id: `${id}-imei`,
        identifier_type: "imei",
        value: imei,
        manufacturer_scope: null,
      },
    ],
  }
}

beforeEach(() => {
  vi.mocked(fetchVariants).mockResolvedValue([cable, charger, phone])
  vi.mocked(fetchServices).mockResolvedValue([fitting] as never)
  vi.mocked(fetchProducts).mockResolvedValue([caseProduct])
  vi.mocked(resolvePrice).mockResolvedValue(price)
  vi.mocked(fetchDevices).mockResolvedValue([])
  vi.mocked(fetchDevicePage).mockResolvedValue({ items: [], next_cursor: null })
  vi.mocked(fetchVariantByBarcode).mockRejectedValue(
    new ApiRequestError("Not found", 404, "not_found")
  )
})
afterEach(() => vi.resetAllMocks())

function renderField(
  onResolved = vi.fn(),
  existingDeviceIds: string[] = [],
  autoFocusOnMount = false,
  startCode?: string
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ItemSearchField
        onResolved={onResolved}
        customerId="customer-1"
        existingDeviceIds={existingDeviceIds}
        autoFocusOnMount={autoFocusOnMount}
        startCode={startCode}
      />
      <input aria-label="Next field" />
    </QueryClientProvider>
  )
  return {
    onResolved,
    input: screen.getByRole("combobox", { name: "Add item" }),
  }
}

describe("itemSuggestions", () => {
  it("matches active items and services by name, SKU, barcode or product name", () => {
    expect(
      itemSuggestions("usb", [cable, charger, phone], [fitting]).map(
        (item) => item.value
      )
    ).toEqual(["variant:cable", "variant:charger"])
    expect(
      itemSuggestions("629100", [cable], []).map((item) => item.id)
    ).toEqual(["cable"])
    expect(itemSuggestions("phone", [phone], [])).toEqual([
      expect.objectContaining({
        value: "device_model:phone",
        kind: "device_model",
        detail: "PHONE-1 · choose a device",
      }),
    ])
    expect(itemSuggestions("screen", [], [fitting])[0]).toMatchObject({
      kind: "service",
      detail: "Service",
    })
    expect(itemSuggestions("  ", [cable], [fitting])).toEqual([])
    // Variants are named and matched with their product.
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
    // The title joins product and variant without repeating the product.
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
  it("adds the item code it opens with once, and asks which device for a serialized item", async () => {
    // New invoice on a catalog item: a quantity item lands on a line.
    const counted = renderField(vi.fn(), [], false, "CABLE-1")
    await waitFor(() => expect(counted.onResolved).toHaveBeenCalledOnce())
    expect(counted.onResolved.mock.calls[0][0]).toMatchObject({
      kind: "variant",
      id: "cable",
      resolvedPrice: price,
    })
    expect(counted.input).toHaveValue("")
    cleanup()

    // A device is sold by its own number, so the field asks for the unit.
    const serialized = renderField(vi.fn(), [], false, "PHONE-1")
    expect(
      await screen.findByRole("dialog", { name: "Choose a device" })
    ).toBeInTheDocument()
    expect(serialized.onResolved).not.toHaveBeenCalled()
  })

  it("focuses only from a mount handoff, once, and never steals another control's focus", async () => {
    // An ordinarily opened search field is not focused.
    const plain = renderField()
    expect(plain.input).not.toHaveFocus()
    cleanup()

    // A handoff does not take focus from another control.
    render(<input aria-label="Elsewhere" />)
    const elsewhere = screen.getByRole("textbox", { name: "Elsewhere" })
    elsewhere.focus()
    const handedOff = renderField(vi.fn(), [], true)
    expect(elsewhere).toHaveFocus()
    expect(handedOff.input).not.toHaveFocus()
    cleanup()

    const user = userEvent.setup()
    const queryClient = new QueryClient()
    const onResolved = vi.fn()
    const field = (autoFocusOnMount: boolean) => (
      <QueryClientProvider client={queryClient}>
        <ItemSearchField
          customerId={null}
          onResolved={onResolved}
          autoFocusOnMount={autoFocusOnMount}
        />
        <input aria-label="Next field" />
      </QueryClientProvider>
    )
    const { rerender } = render(field(true))
    const input = screen.getByRole("combobox", { name: "Add item" })
    expect(input).toHaveFocus()
    await user.click(screen.getByRole("textbox", { name: "Next field" }))
    rerender(field(false))
    rerender(field(true))
    expect(screen.getByRole("textbox", { name: "Next field" })).toHaveFocus()
  })

  it("adds an exact device by IMEI on Enter with its customer price and refuses one already added", async () => {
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
    expect(input).toHaveFocus()
    await user.keyboard("356000000000001{Enter}")
    await waitFor(() => expect(onResolved).toHaveBeenCalledTimes(2))
    expect(input).toHaveFocus()
    cleanup()

    // A device already on the document is reported instead of searched.
    vi.mocked(fetchVariantByBarcode).mockClear()
    const duplicate = renderField(vi.fn(), ["device-1"])
    await user.type(duplicate.input, "356000000000001{Enter}")
    expect(
      await screen.findByText("This device is already on the document")
    ).toBeInTheDocument()
    expect(duplicate.input).toHaveAttribute("aria-invalid", "true")
    expect(fetchVariantByBarcode).not.toHaveBeenCalled()
    expect(duplicate.onResolved).not.toHaveBeenCalled()
  })

  it("keeps scan focus while a lookup is pending, or the next field's after tabbing away", async () => {
    let rejectPrice!: (reason: Error) => void
    vi.mocked(fetchDevices).mockResolvedValue([device])
    vi.mocked(resolvePrice).mockReturnValue(
      new Promise<ResolvedPrice>((_resolve, reject) => {
        rejectPrice = reject
      })
    )
    const user = userEvent.setup()
    const { input, onResolved } = renderField()
    await user.type(input, "356000000000001{Enter}")
    await waitFor(() => expect(resolvePrice).toHaveBeenCalled())
    expect(input).not.toBeDisabled()
    expect(input).toHaveAttribute("readonly")
    expect(input).toHaveAttribute("aria-busy", "true")
    expect(input).toHaveFocus()
    input.blur()
    rejectPrice(new Error("Price unavailable. Try again."))
    await screen.findByText("Price unavailable. Try again.")
    expect(input).toHaveFocus()
    expect(input).not.toHaveAttribute("readonly")
    expect(input).toHaveValue("356000000000001")
    expect(onResolved).not.toHaveBeenCalled()

    // Tabbing away during a pending add keeps focus on the next field
    // whether the add succeeds or fails.
    for (const outcome of ["success", "failure"]) {
      cleanup()
      vi.mocked(resolvePrice).mockClear()
      let completePrice!: (price: ResolvedPrice) => void
      let failPrice!: (error: Error) => void
      vi.mocked(resolvePrice).mockReturnValue(
        new Promise<ResolvedPrice>((resolve, reject) => {
          completePrice = resolve
          failPrice = reject
        })
      )
      const pending = renderField()
      await user.type(pending.input, "356000000000001{Enter}")
      await waitFor(() => expect(resolvePrice).toHaveBeenCalled())
      await user.tab()
      const nextField = screen.getByRole("textbox", { name: "Next field" })
      expect(nextField).toHaveFocus()
      if (outcome === "success") {
        completePrice(price)
        await waitFor(() => expect(pending.onResolved).toHaveBeenCalledOnce())
      } else {
        failPrice(new Error("Price unavailable. Try again."))
        await screen.findByText("Price unavailable. Try again.")
      }
      expect(nextField).toHaveFocus()
      expect(pending.input).not.toHaveAttribute("readonly")
    }
  })

  it("adds a single autocomplete match, a catalog barcode or a variant under its product name", async () => {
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
    cleanup()

    // A code that is no device falls back to a catalog barcode.
    vi.mocked(fetchVariantByBarcode).mockResolvedValue(cable)
    const barcode = renderField()
    await user.type(barcode.input, "6291000000001{Enter}")
    await waitFor(() =>
      expect(barcode.onResolved).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "variant", id: "cable" })
      )
    )
    cleanup()

    // A variant is suggested and added under its product name.
    vi.mocked(fetchVariantByBarcode).mockRejectedValue(
      new ApiRequestError("Not found", 404, "not_found")
    )
    vi.mocked(fetchVariants).mockResolvedValue([cable, iphoneCase])
    vi.mocked(fetchProducts).mockClear()
    const named = renderField()
    await waitFor(() => expect(fetchProducts).toHaveBeenCalled())
    await user.type(named.input, "iphone")
    expect(
      await screen.findByRole("option", { name: /iPhone case · White/ })
    ).toBeInTheDocument()
    await user.keyboard("{Enter}")
    await waitFor(() =>
      expect(named.onResolved).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "variant",
          id: "case-white",
          title: "iPhone case · White",
        })
      )
    )
  })

  it("keeps a failed camera scan in the field, and adds a found one like a keyboard scan", async () => {
    cameraScan.code = "0000000000000"
    const user = userEvent.setup()
    const failed = renderField()
    await user.click(screen.getByRole("button", { name: "Scan with camera" }))
    await user.click(
      screen.getByRole("button", { name: "Capture test barcode" })
    )
    expect(
      await screen.findByText("No item matches “0000000000000”")
    ).toBeInTheDocument()
    expect(failed.input).toHaveValue("0000000000000")
    expect(failed.onResolved).not.toHaveBeenCalled()
    cleanup()

    vi.mocked(fetchVariantByBarcode).mockResolvedValue(cable)
    cameraScan.code = "6291000000001"
    const { onResolved } = renderField()
    await user.click(screen.getByRole("button", { name: "Scan with camera" }))
    await user.click(
      screen.getByRole("button", { name: "Capture test barcode" })
    )
    await waitFor(() =>
      expect(onResolved).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "variant", id: "cable" })
      )
    )
    expect(fetchVariantByBarcode).toHaveBeenCalledWith("6291000000001")
  })

  it("opens a unit picker for a serialized model barcode and adds the chosen unit", async () => {
    vi.mocked(fetchVariantByBarcode).mockResolvedValue(phone)
    vi.mocked(fetchDevicePage)
      .mockResolvedValueOnce({
        items: [
          phoneUnit("unit-1", "990000000000010"),
          phoneUnit("unit-3", "990000000000036"),
        ],
        next_cursor: "next",
      })
      .mockResolvedValueOnce({
        items: [phoneUnit("unit-2", "990000000000028")],
        next_cursor: null,
      })
    const user = userEvent.setup()
    const { onResolved, input } = renderField(vi.fn(), ["unit-1"])
    await waitFor(() => expect(fetchVariants).toHaveBeenCalled())
    await user.type(input, "0012345678001{Enter}")

    const picker = await screen.findByRole("dialog", {
      name: "Choose a device",
    })
    expect(picker).toHaveTextContent("Phone 17 is sold by IMEI or serial")
    // The server filters by model and availability before paging.
    expect(fetchDevicePage).toHaveBeenCalledWith({
      status: "available",
      variant_id: "phone",
      cursor: null,
      limit: 100,
    })
    expect(
      await screen.findByRole("button", { name: /990000000000036/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /990000000000010/ })
    ).not.toBeInTheDocument()
    expect(screen.getByText("1+ available")).toBeInTheDocument()

    // More than one page: Load more reads the next page with the cursor.
    await user.click(screen.getByRole("button", { name: "Load more devices" }))
    const unit = await screen.findByRole("button", { name: /990000000000028/ })
    expect(fetchDevicePage).toHaveBeenLastCalledWith({
      status: "available",
      variant_id: "phone",
      cursor: "next",
      limit: 100,
    })
    expect(
      screen.queryByRole("button", { name: "Load more devices" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("2 available")).toBeInTheDocument()
    expect(screen.queryByText(/Device tab/)).not.toBeInTheDocument()

    await user.click(unit)
    await waitFor(() =>
      expect(onResolved).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "device",
          id: "unit-2",
          variantId: "phone",
          identifiers: ["990000000000028"],
          resolvedPrice: price,
        })
      )
    )
    expect(input).toHaveValue("")
    expect(
      screen.queryByRole("dialog", { name: "Choose a device" })
    ).not.toBeInTheDocument()
  })

  it("opens the unit picker from a model suggestion and explains an empty or fully added model", async () => {
    const user = userEvent.setup()
    const { onResolved, input } = renderField()
    await waitFor(() => expect(fetchVariants).toHaveBeenCalled())
    await user.type(input, "phone 17")
    await user.click(await screen.findByRole("option", { name: /Phone 17/ }))
    expect(
      await screen.findByText("No Phone 17 devices in stock")
    ).toBeInTheDocument()
    expect(onResolved).not.toHaveBeenCalled()
    // Choosing never fills the field with the option label.
    expect(input).toHaveValue("phone 17")
    cleanup()

    // Every available unit is already on the document.
    vi.mocked(fetchDevicePage).mockResolvedValue({
      items: [phoneUnit("unit-1", "990000000000010")],
      next_cursor: null,
    })
    const added = renderField(vi.fn(), ["unit-1"])
    await user.type(added.input, "PHONE-1{Enter}")
    expect(
      await screen.findByText("No other Phone 17 devices in stock")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Every available device is already on this document.")
    ).toBeInTheDocument()
  })

  it("closes the suggestion list after a choice, leaving no empty popup, and keeps typed text when it closes", async () => {
    const user = userEvent.setup()
    const { onResolved, input } = renderField()
    await waitFor(() => expect(fetchServices).toHaveBeenCalled())
    await user.type(input, "usb")
    await user.click(
      await screen.findByRole("option", { name: /USB-C charger/ })
    )
    await waitFor(() => expect(onResolved).toHaveBeenCalledOnce())
    expect(input).toHaveValue("")
    expect(input).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("listbox")).toBeNull()
    expect(screen.queryByText("No matching items")).toBeNull()
    // The next scanner read lands without clicking the input again.
    expect(input).toHaveFocus()
    await user.keyboard("fitting{Enter}")
    await waitFor(() => expect(onResolved).toHaveBeenCalledTimes(2))
    expect(input).toHaveFocus()
    await user.keyboard("zz")
    expect(screen.queryByRole("listbox")).toBeNull()
    expect(screen.queryByText("No matching items")).toBeNull()
    cleanup()

    const typed = renderField()
    await waitFor(() => expect(fetchVariants).toHaveBeenCalled())
    await user.type(typed.input, "usb")
    expect(
      await screen.findByRole("option", { name: /USB-C cable/ })
    ).toBeInTheDocument()
    await user.type(typed.input, "zz")
    await waitFor(() =>
      expect(screen.queryByRole("option")).not.toBeInTheDocument()
    )
    expect(typed.input).toHaveValue("usbzz")
  })
})
