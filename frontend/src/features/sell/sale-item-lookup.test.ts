import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  fetchDevices,
  fetchVariantByBarcode,
  resolvePrice,
  validateCatalogConversion,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import type { DeviceView, ResolvedPrice, Variant } from "@/lib/types"
import {
  cartDeviceIds,
  deviceCartLine,
  editAccessoryLine,
  editPricedLine,
  lookupSellableDevice,
  lookupVariantByBarcode,
  planAccessoryRepeat,
  prepareAccessoryLine,
  repeatedServiceMessage,
  prepareServiceLine,
  repriceLinesForCustomer,
  resolveLinePrice,
  validateAccessoryDraft,
  validateServiceDraft,
} from "./sale-item-lookup"
import {
  REPEATED_LINE_ATTENTION,
  transactionUnitPriceSource,
  type CartLine,
} from "./sale-lines"

vi.mock("@/lib/api", () => ({
  fetchDevices: vi.fn(),
  fetchVariantByBarcode: vi.fn(),
  resolvePrice: vi.fn(),
  validateCatalogConversion: vi.fn(),
}))

const saved = (price: string | null): ResolvedPrice => ({
  price,
  source_type: "base",
  source_label: "Base price",
  price_group_id: null,
})

function device(overrides: Partial<DeviceView> = {}): DeviceView {
  return {
    id: "device-1",
    variant_id: "variant-phone",
    condition_at_acquisition: "new",
    status: "available",
    acquisition_cost: null,
    current_cost: null,
    notes: "",
    identifiers: ["356000000000001", "356000000000002"].map((value) => ({
      id: `identifier-${value}`,
      identifier_type: "imei",
      value,
      manufacturer_scope: null,
    })),
    warranties: [],
    ...overrides,
  }
}

const serviceLine: CartLine = {
  key: "s1",
  kind: "service",
  service_id: "service-1",
  label: "Fitting",
  unit_price: "20.00",
  price_source: saved("20.00"),
  price_overridden: false,
  price_needs_confirmation: false,
}
const accessoryLine: Extract<CartLine, { kind: "accessory" }> = {
  key: "a1",
  kind: "accessory",
  variant_id: "variant-case",
  label: "CASE Case",
  quantity: "1",
  base_unit_symbol: "pc",
  stock_precision_class: "whole",
  unit_price: "10.00",
  price_source: saved("10.00"),
  price_overridden: false,
  price_needs_confirmation: false,
}

afterEach(() => {
  vi.mocked(fetchDevices).mockReset()
  vi.mocked(fetchVariantByBarcode).mockReset()
  vi.mocked(resolvePrice).mockReset()
  vi.mocked(validateCatalogConversion).mockReset()
})

describe("resolveLinePrice", () => {
  it("uses the saved price when no price is entered", async () => {
    vi.mocked(resolvePrice).mockResolvedValue(saved("50.00"))
    await expect(
      resolveLinePrice({
        kind: "variant",
        id: "v",
        enteredPrice: " ",
        customerId: "",
        canOverridePrice: false,
      })
    ).resolves.toEqual({
      resolved: saved("50.00"),
      unitPrice: "50.00",
      overridden: false,
    })
    expect(resolvePrice).toHaveBeenCalledWith("variant", "v", undefined)
  })

  it("rejects an override without permission and a missing price", async () => {
    vi.mocked(resolvePrice).mockResolvedValue(saved("50.00"))
    await expect(
      resolveLinePrice({
        kind: "service",
        id: "s",
        enteredPrice: "40",
        customerId: "party-1",
        canOverridePrice: false,
      })
    ).rejects.toThrow("Only an owner or accountant can change a saved price")
    expect(resolvePrice).toHaveBeenCalledWith("service", "s", "party-1")
    vi.mocked(resolvePrice).mockResolvedValue(saved(null))
    await expect(
      resolveLinePrice({
        kind: "service",
        id: "s",
        enteredPrice: "",
        customerId: "",
        canOverridePrice: true,
      })
    ).rejects.toThrow("No saved price")
  })

  it("marks an authorized override", async () => {
    vi.mocked(resolvePrice).mockResolvedValue(saved("50.00"))
    await expect(
      resolveLinePrice({
        kind: "variant",
        id: "v",
        enteredPrice: "45",
        customerId: "",
        canOverridePrice: true,
      })
    ).resolves.toMatchObject({ unitPrice: "45.00", overridden: true })
  })
})

describe("lookupSellableDevice", () => {
  it("falls back from IMEI to serial and returns an available device", async () => {
    vi.mocked(fetchDevices)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([device()])
    await expect(lookupSellableDevice("SN1", [])).resolves.toEqual({
      status: "found",
      value: device(),
    })
    expect(fetchDevices).toHaveBeenNthCalledWith(1, { imei: "SN1" })
    expect(fetchDevices).toHaveBeenNthCalledWith(2, { serial: "SN1" })
  })

  it.each([
    [
      [device(), device({ id: "device-2" })],
      [],
      "More than one device has this serial number. Use its IMEI.",
    ],
    [[], [], "No device found with that IMEI or serial number"],
    [
      [device({ status: "sold" })],
      [],
      "This device is sold, so it can't be added.",
    ],
    [[device()], ["device-1"], "Device already in cart"],
  ])("rejects %#", async (matches, existing, message) => {
    vi.mocked(fetchDevices).mockResolvedValue(matches)
    await expect(lookupSellableDevice("x", existing)).resolves.toMatchObject({
      status: "rejected",
      message,
    })
  })

  it("throws API failures for the caller", async () => {
    vi.mocked(fetchDevices).mockRejectedValue(
      new ApiRequestError("Forbidden", 403, "forbidden")
    )
    await expect(lookupSellableDevice("x", [])).rejects.toThrow("Forbidden")
  })

  it("builds a device line with joined identifiers", () => {
    const line = deviceCartLine(
      device(),
      { resolved: saved("900.00"), unitPrice: "900.00", overridden: false },
      undefined
    )
    expect(line).toMatchObject({
      key: "device-1",
      identifier: "356000000000001 / 356000000000002",
      label: "Device",
      unit_price: "900.00",
      price_needs_confirmation: false,
    })
    expect(cartDeviceIds([line, serviceLine])).toEqual(["device-1"])
  })
})

describe("lookupVariantByBarcode", () => {
  it("accepts quantity items and rejects serialized or unknown barcodes", async () => {
    vi.mocked(fetchVariantByBarcode).mockResolvedValueOnce({
      id: "v1",
      tracking_mode: "quantity",
    } as Variant)
    await expect(lookupVariantByBarcode("123")).resolves.toMatchObject({
      status: "found",
      value: { id: "v1" },
    })
    vi.mocked(fetchVariantByBarcode).mockResolvedValueOnce({
      id: "v2",
      tracking_mode: "serialized",
    } as Variant)
    await expect(lookupVariantByBarcode("456")).resolves.toMatchObject({
      status: "rejected",
      message: expect.stringContaining("This barcode is a device"),
    })
    vi.mocked(fetchVariantByBarcode).mockRejectedValueOnce(new Error("404"))
    await expect(lookupVariantByBarcode("789")).resolves.toMatchObject({
      status: "rejected",
      message: expect.stringContaining("Barcode not found"),
    })
  })
})

describe("repriceLinesForCustomer", () => {
  it("keeps pack prices, keeps overrides and follows saved prices", async () => {
    vi.mocked(resolvePrice).mockResolvedValue(saved("18.00"))
    const pack = { ...accessoryLine, key: "p", pack_version_id: "pack-1" }
    const overridden = { ...serviceLine, key: "o", price_overridden: true }
    const repriced = await repriceLinesForCustomer(
      [pack, overridden, serviceLine],
      "party-1"
    )
    expect(repriced[0]).toBe(pack)
    expect(repriced[1]).toMatchObject({
      unit_price: "20.00",
      price_overridden: true,
      price_source: saved("18.00"),
    })
    expect(repriced[2]).toMatchObject({
      unit_price: "18.00",
      price_overridden: false,
      price_needs_confirmation: false,
    })
    expect(resolvePrice).toHaveBeenCalledTimes(2)
    expect(resolvePrice).toHaveBeenCalledWith("service", "service-1", "party-1")
  })

  it("requires confirmation when the customer has no saved price", async () => {
    vi.mocked(resolvePrice).mockResolvedValue(saved(null))
    const [line] = await repriceLinesForCustomer([serviceLine], "")
    expect(line).toMatchObject({
      unit_price: "20.00",
      price_needs_confirmation: true,
    })
  })
})

describe("draft validation", () => {
  it("validates accessory quantity before price", () => {
    expect(
      validateAccessoryDraft({
        variantId: "",
        quantity: "1",
        enteredPrice: "1",
      })
    ).toMatchObject({ ok: false, field: "quantity" })
    expect(
      validateAccessoryDraft({
        variantId: "v",
        quantity: "1.23456",
        enteredPrice: "1",
      })
    ).toMatchObject({ ok: false, field: "quantity" })
    expect(
      validateAccessoryDraft({
        variantId: "v",
        quantity: "0",
        enteredPrice: "",
      })
    ).toMatchObject({ ok: false, field: "quantity" })
    expect(
      validateAccessoryDraft({
        variantId: "v",
        quantity: " 2 ",
        enteredPrice: "x",
      })
    ).toMatchObject({ ok: false, field: "price" })
    expect(
      validateAccessoryDraft({
        variantId: "v",
        quantity: " 2 ",
        enteredPrice: "3",
      })
    ).toEqual({ ok: true, value: { quantity: "2", unitPrice: "3.00" } })
  })

  it("validates service fees", () => {
    expect(validateServiceDraft("1.001")).toMatchObject({
      ok: false,
      message: "Enter a QAR fee with no more than 2 decimal places",
    })
    expect(validateServiceDraft("5")).toEqual({
      ok: true,
      value: { unitPrice: "5.00" },
    })
  })
})

describe("line preparation", () => {
  it("prices a pack accessory as an authorized transaction-unit price", async () => {
    vi.mocked(validateCatalogConversion).mockResolvedValue({
      pack_version_id: "pack-1",
      transaction_quantity: "2",
      stock_quantity: "24",
      stock_precision_class: "whole",
    })
    const prepared = await prepareAccessoryLine({
      variantId: "variant-case",
      packVersionId: "pack-1",
      quantity: "2",
      enteredPrice: "100",
      customerId: "",
      canOverridePrice: true,
      variant: { sku: "CASE", name: "Case", base_unit_symbol: "pc" },
      stockPrecisionClass: "whole",
      packSymbol: undefined,
      key: "k",
    })
    expect(resolvePrice).not.toHaveBeenCalled()
    expect(prepared.conversion?.stock_quantity).toBe("24")
    expect(prepared.line).toMatchObject({
      key: "k",
      label: "Case",
      item_code: "CASE",
      pack_version_id: "pack-1",
      transaction_unit_symbol: "pack",
      unit_price: "100.00",
      price_source: transactionUnitPriceSource,
    })
  })

  it("prices a loose accessory and a service through the saved price", async () => {
    vi.mocked(resolvePrice).mockResolvedValue(saved("7.00"))
    const prepared = await prepareAccessoryLine({
      variantId: "variant-case",
      packVersionId: undefined,
      quantity: "3",
      enteredPrice: "",
      customerId: "party-1",
      canOverridePrice: false,
      variant: undefined,
      stockPrecisionClass: null,
      packSymbol: undefined,
      key: "k",
    })
    expect(validateCatalogConversion).not.toHaveBeenCalled()
    expect(prepared).toEqual({
      conversion: null,
      line: expect.objectContaining({
        label: "variant-case",
        unit_price: "7.00",
        base_unit_symbol: null,
      }),
    })
    expect(prepared.line).not.toHaveProperty("pack_version_id")
    const service = await prepareServiceLine({
      serviceId: "service-1",
      enteredPrice: "7",
      customerId: "",
      canOverridePrice: false,
      serviceName: "Fitting",
      key: "s",
    })
    expect(service).toMatchObject({ key: "s", label: "Fitting" })
  })
})

describe("line edits", () => {
  it("rejects invalid accessory edits before calling the API", async () => {
    await expect(
      editAccessoryLine({
        line: accessoryLine,
        quantity: "1.5",
        unitPrice: "10",
        customerId: "",
        canOverridePrice: true,
      })
    ).resolves.toEqual({
      ok: false,
      message: "Whole-unit stock needs an integer quantity",
    })
    expect(resolvePrice).not.toHaveBeenCalled()
  })

  it("rechecks pack conversions and pack-price permission", async () => {
    const pack = { ...accessoryLine, pack_version_id: "pack-1" }
    await expect(
      editAccessoryLine({
        line: pack,
        quantity: "2",
        unitPrice: "12",
        customerId: "",
        canOverridePrice: false,
      })
    ).resolves.toMatchObject({ ok: false })
    vi.mocked(validateCatalogConversion).mockRejectedValue(
      new ApiRequestError("Pack retired", 409, "conflict")
    )
    await expect(
      editAccessoryLine({
        line: pack,
        quantity: "2",
        unitPrice: "10",
        customerId: "",
        canOverridePrice: false,
      })
    ).resolves.toEqual({ ok: false, message: "Pack retired" })
  })

  it("clears only held conversion attention after a successful pack quantity correction", async () => {
    vi.mocked(validateCatalogConversion).mockResolvedValue({
      pack_version_id: "pack-1",
      transaction_quantity: "2",
      stock_quantity: "24",
      stock_precision_class: "whole",
    })
    const result = await editAccessoryLine({
      line: {
        ...accessoryLine,
        pack_version_id: "pack-1",
        attention: "Invalid held quantity",
        held_conversion_attention: true,
      },
      quantity: "2",
      unitPrice: "10",
      customerId: "",
      canOverridePrice: false,
    })
    expect(result).toMatchObject({
      ok: true,
      patch: { attention: null, held_conversion_attention: false },
    })
    const unavailable = await editAccessoryLine({
      line: {
        ...accessoryLine,
        pack_version_id: "pack-1",
        attention: "Item inactive",
      },
      quantity: "2",
      unitPrice: "10",
      customerId: "",
      canOverridePrice: false,
    })
    expect(unavailable.ok && unavailable.patch).not.toHaveProperty("attention")
  })

  it("keeps the repeated-line guidance after a held pack quantity correction", async () => {
    vi.mocked(validateCatalogConversion).mockResolvedValue({
      pack_version_id: "pack-1",
      transaction_quantity: "2",
      stock_quantity: "24",
      stock_precision_class: "whole",
    })
    const result = await editAccessoryLine({
      line: {
        ...accessoryLine,
        pack_version_id: "pack-1",
        attention: "Invalid held quantity",
        held_conversion_attention: true,
        repeated_attention: true,
      },
      quantity: "2",
      unitPrice: "10",
      customerId: "",
      canOverridePrice: false,
    })
    expect(result).toMatchObject({
      ok: true,
      patch: {
        attention: REPEATED_LINE_ATTENTION,
        held_conversion_attention: false,
      },
    })
    expect(result.ok && result.patch).not.toHaveProperty("repeated_attention")
  })

  it("returns a price patch for device and service edits", async () => {
    vi.mocked(resolvePrice).mockResolvedValue(saved("20.00"))
    await expect(
      editPricedLine({
        line: serviceLine,
        unitPrice: "25",
        customerId: "",
        canOverridePrice: true,
      })
    ).resolves.toEqual({
      ok: true,
      patch: {
        price_source: saved("20.00"),
        unit_price: "25.00",
        price_overridden: true,
        price_needs_confirmation: true,
      },
    })
    await expect(
      editPricedLine({
        line: serviceLine,
        unitPrice: "25",
        customerId: "",
        canOverridePrice: false,
      })
    ).resolves.toMatchObject({ ok: false })
  })
})

describe("repeated accessories and services", () => {
  const existing: CartLine = {
    key: "line-1",
    kind: "accessory",
    variant_id: "variant-case",
    label: "CASE Case",
    quantity: "2",
    base_unit_symbol: "pc",
    stock_precision_class: "whole",
    unit_price: "15.50",
    price_source: saved("15.50"),
    price_overridden: false,
    price_needs_confirmation: false,
  }
  const plan = (
    lines: CartLine[],
    overrides: Partial<Parameters<typeof planAccessoryRepeat>[0]> = {}
  ) =>
    planAccessoryRepeat({
      lines,
      variantId: "variant-case",
      packVersionId: undefined,
      quantity: "1",
      unitPrice: "15.50",
      title: "CASE Case",
      ...overrides,
    })

  it("treats an accessory not in the cart as new", () => {
    expect(plan([])).toEqual({ kind: "new" })
    expect(plan([existing], { variantId: "variant-other" })).toEqual({
      kind: "new",
    })
  })

  it("merges the same unit and price into the existing line quantity", () => {
    expect(plan([existing])).toEqual({
      kind: "merge",
      line: existing,
      quantity: "3",
    })
    expect(plan([existing], { quantity: "0.5" })).toMatchObject({
      kind: "merge",
      quantity: "2.5",
    })
  })

  it.each([
    ["a different unit", { packVersionId: "pack-1" }, {}],
    ["a different price", { unitPrice: "20.00" }, {}],
    ["a discounted line", {}, { discount_percent: "10" }],
    ["an unconfirmed price", {}, { price_needs_confirmation: true }],
    ["a flagged line", {}, { attention: "Remove the line." }],
  ])(
    "refuses a repeat against %s with a plain message",
    (_name, draft, patch) => {
      expect(plan([{ ...existing, ...patch } as CartLine], draft)).toEqual({
        kind: "refused",
        message:
          "CASE Case is already in the cart. Change its quantity or price in the cart.",
      })
    }
  )

  it("explains that a service can be sold once per sale", () => {
    expect(repeatedServiceMessage("Setup")).toBe(
      "Setup is already in the cart. A service can be sold once per sale."
    )
  })
})
