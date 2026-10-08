import { describe, expect, it, vi } from "vite-plus/test"

import type { ResolvedItem } from "@/features/sales-documents/use-item-lookup"
import { ApiRequestError } from "@/lib/http"
import type { DeviceView, ResolvedPrice } from "@/lib/types"
import { hydrateInvoiceDraftLines } from "./invoice-draft-hydration"
import {
  addInvoiceLine,
  applyRepricedLine,
  confirmInvoiceLinePrice,
  emptyInvoiceEditorState,
  invoiceCartLines,
  invoiceDraftContent,
  invoiceLineError,
  invoiceLineFromResolved,
  invoicePaperRows,
  withEnteredInvoicePrice,
  withInvoicePack,
  type InvoiceEditorLine,
} from "./invoice-editor-model"

const saved = (price: string | null): ResolvedPrice => ({
  price,
  source_type: "base",
  source_label: "Base price",
  price_group_id: null,
})

const cable: ResolvedItem = {
  kind: "variant",
  id: "variant-cable",
  title: "USB-C Cable",
  identifiers: ["SKU CABLE-1"],
  baseUnitSymbol: "pc",
  variant: {
    id: "variant-cable",
    sku: "CABLE-1",
    barcode: null,
    name: "USB-C Cable",
    tracking_mode: "quantity",
    base_selling_price: "15.00",
    base_unit_symbol: "pc",
    is_active: true,
  },
  resolvedPrice: saved("15.00"),
}

const repair: ResolvedItem = {
  kind: "service",
  id: "service-repair",
  title: "Screen repair",
  identifiers: [],
  service: { id: "service-repair", name: "Screen repair", is_active: true },
  resolvedPrice: saved(null),
}

function line(overrides: Partial<InvoiceEditorLine> = {}): InvoiceEditorLine {
  return { ...invoiceLineFromResolved(cable, "whole"), key: "l1", ...overrides }
}

describe("invoice draft content", () => {
  it("saves blanks as missing, unparseable numbers as missing and the reference on one line", () => {
    const content = invoiceDraftContent({
      ...emptyInvoiceEditorState("customer-1"),
      memo: "  ",
      discount: "abc",
      customer_reference: "PO\n12",
      customer_notes: "Gate 2\nCall first",
      lines: [
        line({ quantity: "2.", unit_price: "15.5" }),
        {
          ...invoiceLineFromResolved(repair),
          key: "l2",
          unit_price: "",
        },
      ],
    })
    expect(content).toEqual({
      party_id: "customer-1",
      memo: null,
      discount_amount: null,
      manual_discount_reason: null,
      warranty_policy_id: null,
      customer_reference: "PO 12",
      customer_notes: "Gate 2\nCall first",
      lines: [
        {
          client_line_id: "l1",
          kind: "accessory",
          variant_id: "variant-cable",
          quantity: null,
          unit_price: "15.50",
          pack_version_id: null,
        },
        {
          client_line_id: "l2",
          kind: "service",
          service_id: "service-repair",
          unit_price: null,
        },
      ],
    })
  })

  it("posts only complete lines and paper shows the incomplete amount as missing", () => {
    const service = { ...invoiceLineFromResolved(repair), key: "l2" }
    expect(invoiceLineError(service)).toMatch(/No saved price/)
    expect(invoiceCartLines([line(), service])).toBeNull()
    const priced = withEnteredInvoicePrice(service, "120")
    expect(priced.price_needs_confirmation).toBe(false)
    expect(invoiceCartLines([line(), priced])).toEqual([
      expect.objectContaining({ kind: "accessory", quantity: "1" }),
      expect.objectContaining({ kind: "service", unit_price: "120.00" }),
    ])
    expect(invoicePaperRows([line({ quantity: "x" })])[0].amount).toBeNull()
  })
})

describe("invoice lines", () => {
  it("adds another unit of an accessory and refuses a repeated service", () => {
    const first = addInvoiceLine([], cable, "whole")
    expect(first.lines).toHaveLength(1)
    const second = addInvoiceLine(first.lines, cable, "whole")
    expect(second.lines).toHaveLength(1)
    expect(second.lines[0].quantity).toBe("2")
    const withService = addInvoiceLine(second.lines, repair).lines
    const repeated = addInvoiceLine(withService, repair)
    expect(repeated.lines).toHaveLength(2)
    expect(repeated.message).toBe("Screen repair is already on this invoice")
  })

  it("needs confirmation for a changed price and records an override", () => {
    const changed = withEnteredInvoicePrice(line(), "12.00")
    expect(changed).toMatchObject({
      unit_price: "12.00",
      price_overridden: true,
      price_needs_confirmation: true,
    })
    expect(invoiceCartLines([changed])?.[0].price_needs_confirmation).toBe(true)
    const confirmed = confirmInvoiceLinePrice(changed)
    expect(confirmed.price_needs_confirmation).toBe(false)
    expect(confirmed.price_basis).toBe("12.00")
    // Partial typing keeps the text and the earlier flags.
    expect(withEnteredInvoicePrice(confirmed, "12.")).toMatchObject({
      unit_price: "12.",
      price_needs_confirmation: false,
    })
  })

  it("rejects fractional whole-unit quantities and requires a pack price", () => {
    expect(invoiceLineError(line({ quantity: "1.5" }))).toMatch(/integer/)
    const pack = withInvoicePack(line(), { id: "pack-1", symbol: "box" })
    expect(pack.unit_price).toBe("")
    expect(invoiceLineError(pack)).toMatch(/transaction unit/)
    expect(
      invoiceLineError({ ...pack, quantity: "1.5", unit_price: "90" })
    ).toBeNull()
    const priced = withEnteredInvoicePrice(pack, "90")
    expect(invoiceCartLines([priced])?.[0]).toMatchObject({
      pack_version_id: "pack-1",
      transaction_unit_symbol: "box",
      unit_price: "90.00",
    })
  })

  it("adopts a repriced customer price as the new confirmed basis", () => {
    const next = applyRepricedLine(line(), {
      key: "l1",
      kind: "accessory",
      variant_id: "variant-cable",
      label: "USB-C Cable",
      quantity: "1",
      base_unit_symbol: "pc",
      stock_precision_class: "whole",
      unit_price: "13.00",
      price_source: saved("13.00"),
      price_overridden: false,
      price_needs_confirmation: false,
    })
    expect(next).toMatchObject({
      unit_price: "13.00",
      price_basis: "13.00",
      price_needs_confirmation: false,
    })
  })
})

describe("hydrateInvoiceDraftLines", () => {
  const device: DeviceView = {
    id: "device-1",
    variant_id: "variant-phone",
    condition_at_acquisition: "new",
    status: "sold",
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

  it("keeps missing or unsellable items as lines needing attention", async () => {
    const resolvePrice = vi.fn(async () => saved("15.00"))
    const fetchDevice = vi.fn(async (id: string) => {
      if (id === "device-1") return device
      throw new ApiRequestError("not found", 404, "not_found")
    })
    const lines = await hydrateInvoiceDraftLines(
      [
        {
          client_line_id: "a",
          kind: "device",
          device_id: "device-1",
          unit_price: "900.00",
        },
        {
          client_line_id: "b",
          kind: "device",
          device_id: "gone",
          unit_price: "1.00",
        },
        {
          client_line_id: "c",
          kind: "accessory",
          variant_id: "variant-cable",
          quantity: "2",
          unit_price: "12.00",
        },
        {
          client_line_id: "d",
          kind: "service",
          service_id: "missing",
          unit_price: "5.00",
        },
      ],
      "customer-1",
      {
        variants: [
          { ...cable.variant, id: "variant-phone", name: "Phone 15" },
          cable.variant,
        ] as never,
        services: [],
        profiles: [],
      },
      { fetchDevice, resolvePrice }
    )
    expect(lines.map((item) => item.key)).toEqual(["a", "b", "c", "d"])
    expect(lines[0]).toMatchObject({
      title: "Phone 15",
      identifiers: ["356000000000001"],
      attention: "Device is sold, not available. Remove the line.",
    })
    expect(lines[1].attention).toMatch(/no longer exists/)
    expect(lines[2]).toMatchObject({
      title: "USB-C Cable",
      quantity: "2",
      unit_price: "12.00",
      price_overridden: true,
      price_needs_confirmation: true,
      attention: null,
    })
    expect(lines[3].attention).toMatch(/service no longer exists/)
    expect(resolvePrice).toHaveBeenCalledWith(
      "variant",
      "variant-cable",
      "customer-1"
    )
  })

  it("titles reloaded lines with their product when catalog titles are known", async () => {
    const lines = await hydrateInvoiceDraftLines(
      [
        {
          client_line_id: "a",
          kind: "device",
          device_id: "device-1",
          unit_price: "900.00",
        },
        {
          client_line_id: "c",
          kind: "accessory",
          variant_id: "variant-cable",
          quantity: "1",
          unit_price: "12.00",
        },
      ],
      null,
      {
        variants: [
          { ...cable.variant, id: "variant-phone", name: "128 GB" },
          cable.variant,
        ] as never,
        services: [],
        profiles: [],
        variantTitles: new Map([["variant-phone", "iPhone 16 · 128 GB"]]),
      },
      {
        fetchDevice: vi.fn(async () => device),
        resolvePrice: vi.fn(async () => saved("12.00")),
      }
    )
    expect(lines[0].title).toBe("iPhone 16 · 128 GB")
    // Without a known title the variant name stands alone.
    expect(lines[1].title).toBe("USB-C Cable")
  })
})
