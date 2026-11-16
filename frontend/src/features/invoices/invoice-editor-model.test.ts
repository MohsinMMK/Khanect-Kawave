import { describe, expect, it, vi } from "vite-plus/test"

import type { ResolvedItem } from "@/features/sales-documents/use-item-lookup"
import { ApiRequestError } from "@/lib/http"
import type { DeviceView, ResolvedPrice } from "@/lib/types"
import { hydrateInvoiceDraftLines } from "./invoice-draft-hydration"
import {
  addInvoiceLine,
  applyRepricedLine,
  confirmInvoiceLinePrice,
  CUSTOMER_TERMS,
  emptyInvoiceEditorState,
  invoiceCartLines,
  invoiceDraftContent,
  invoiceEditorFields,
  invoiceLineAmount,
  invoiceLineDiscountError,
  invoiceLineDiscountLabel,
  invoiceLineError,
  invoiceLineFromResolved,
  invoicePaperRows,
  withBaseUnitPrice,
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
    product_id: "product-cable",
    product_name: "USB-C Cable",
    trim_name: null,
    brand_id: null,
    brand_name: "",
    brand_has_logo: false,
    category_name: null,
    attributes: [],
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

describe("payment terms and line discounts (0081)", () => {
  // 2 × 50.00 = 100.00 gross.
  const priced = (overrides: Partial<InvoiceEditorLine> = {}) =>
    line({ quantity: "2", unit_price: "50.00", ...overrides })

  it("saves terms and discounts only when set and round-trips them", async () => {
    const state = {
      ...emptyInvoiceEditorState("customer-1"),
      terms: { mode: "days" as const, days: "45", dueOn: "2026-11-14" },
      lines: [
        priced({ discount_mode: "percent", discount_value: "12.5" }),
        {
          ...invoiceLineFromResolved(repair),
          key: "l2",
          unit_price: "80.00",
          discount_value: "5",
        },
        { ...priced(), key: "l3", discount_value: "0" },
      ],
    }
    const content = invoiceDraftContent(state)
    expect(content.payment_terms_days).toBe(45)
    expect(content).not.toHaveProperty("due_on")
    expect(content.lines?.[0]).toMatchObject({ discount_percent: "12.50" })
    expect(content.lines?.[0]).not.toHaveProperty("discount_amount")
    expect(content.lines?.[1]).toMatchObject({ discount_amount: "5.00" })
    // Zero means no discount and is left out.
    expect(content.lines?.[2]).not.toHaveProperty("discount_amount")
    expect(content.lines?.[2]).not.toHaveProperty("discount_percent")

    const dated = invoiceDraftContent({
      ...state,
      terms: { ...state.terms, mode: "date" },
    })
    expect(dated.due_on).toBe("2026-11-14")
    expect(dated).not.toHaveProperty("payment_terms_days")
    // Customer terms and walk-in invoices save no override.
    expect(
      invoiceDraftContent({ ...state, terms: CUSTOMER_TERMS })
    ).not.toHaveProperty("payment_terms_days")
    expect(
      invoiceDraftContent({ ...state, party_id: null })
    ).not.toHaveProperty("payment_terms_days")
    expect(
      invoiceDraftContent({
        ...state,
        terms: { ...state.terms, days: "4000" },
      })
    ).not.toHaveProperty("payment_terms_days")

    const fields = invoiceEditorFields(content, null)
    expect(fields.terms).toEqual({ mode: "days", days: "45", dueOn: "" })
    expect(invoiceEditorFields(dated, null).terms).toEqual({
      mode: "date",
      days: "",
      dueOn: "2026-11-14",
    })
    const [hydrated] = await hydrateInvoiceDraftLines(
      [content.lines![0]],
      "customer-1",
      { variants: [cable.variant], services: [], profiles: [] },
      {
        fetchDevice: vi.fn(),
        resolvePrice: vi.fn(async () => saved("50.00")),
      }
    )
    expect(hydrated).toMatchObject({
      discount_mode: "percent",
      discount_value: "12.5",
    })
  })

  it("nets valid discounts and shows them on the line and paper", () => {
    const percent = priced({ discount_mode: "percent", discount_value: "10" })
    expect(invoiceLineAmount(percent)).toBe("90.00")
    expect(invoiceLineDiscountLabel(percent)).toBe("−QAR 10.00 (10%)")
    expect(invoiceCartLines([percent])).toEqual([
      expect.objectContaining({ discount_percent: "10.00" }),
    ])
    expect(invoicePaperRows([percent])[0]).toMatchObject({
      amount: "90.00",
      discountNote: "Line discount −QAR 10.00 (10%)",
    })
    const amount = priced({ discount_value: "15" })
    expect(invoiceLineAmount(amount)).toBe("85.00")
    expect(invoiceLineDiscountLabel(amount)).toBe("−QAR 15.00")
    const none = priced({ discount_value: "0.00" })
    expect(invoiceCartLines([none])?.[0]).not.toHaveProperty("discount_amount")
    expect(invoiceLineDiscountLabel(none)).toBeNull()
  })

  it("validates line discounts like the server", () => {
    expect(invoiceLineDiscountError(priced({ discount_value: "100" }))).toBe(
      null
    )
    expect(invoiceLineDiscountError(priced({ discount_value: "100.01" }))).toBe(
      "The discount cannot be more than the line amount (QAR 100.00)."
    )
    expect(invoiceLineDiscountError(priced({ discount_value: "-1" }))).toBe(
      "Enter a discount in QAR above zero with up to 2 decimals."
    )
    expect(invoiceLineDiscountError(priced({ discount_value: "1.234" }))).toBe(
      "Enter a discount in QAR above zero with up to 2 decimals."
    )
    const percent = (value: string, overrides = {}) =>
      invoiceLineDiscountError(
        priced({
          discount_mode: "percent",
          discount_value: value,
          ...overrides,
        })
      )
    expect(percent("100")).toBeNull()
    expect(percent("100.01")).toBe(
      "Enter a discount percent above 0 and at most 100, with up to 2 decimals."
    )
    expect(percent("1.234")).toBe(
      "Enter a discount percent above 0 and at most 100, with up to 2 decimals."
    )
    expect(percent("0.01", { quantity: "1", unit_price: "0.40" })).toBe(
      "This percent rounds to QAR 0.00 on this line. Enter a larger discount."
    )
    // An invalid discount blocks the line from posting.
    expect(invoiceLineError(priced({ discount_value: "500" }))).toMatch(
      /cannot be more than the line amount/
    )
    expect(invoiceCartLines([priced({ discount_value: "500" })])).toBeNull()
    // The amount shown stays the gross while the discount needs fixing.
    expect(invoiceLineAmount(priced({ discount_value: "500" }))).toBe("100.00")
  })
})

describe("invoice lines", () => {
  it("adds units, refuses a repeated service, and confirms a changed price as an override", () => {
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

  it("rejects fractional whole-unit quantities and requires a pack price", () => {
    expect(invoiceLineError(line({ quantity: "1.5" }))).toMatch(/integer/)
    const pack = withInvoicePack(line(), { id: "pack-1", symbol: "box" })
    expect(pack.unit_price).toBe("")
    expect(invoiceLineError(pack)).toMatch(/for this unit/)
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
    product_name: "Phone",
    product_brand: "",
    variant_name: "Black",
    sku: "PHONE-BLK",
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

  it("keeps missing or unsellable items as lines needing attention until staff choose another unit", async () => {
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
      attention: "This device is already sold. Remove the line.",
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
    const profile = {
      variant_id: "variant-cable",
      base_unit_symbol: "pc",
      stock_precision_class: "whole",
      packs: [
        { id: "pack-old", name: "Old box", symbol: "box", is_active: false },
        { id: "pack-new", name: "Carton", symbol: "ctn", is_active: true },
      ],
    }
    const [inactiveUnit, inactiveItem] = await hydrateInvoiceDraftLines(
      [
        {
          client_line_id: "u",
          kind: "accessory",
          variant_id: "variant-cable",
          quantity: "2",
          unit_price: "90.00",
          pack_version_id: "pack-old",
        },
        {
          client_line_id: "i",
          kind: "accessory",
          variant_id: "variant-gone",
          quantity: "1",
          unit_price: "90.00",
          pack_version_id: "pack-old",
        },
      ],
      null,
      {
        variants: [
          cable.variant,
          { ...cable.variant, id: "variant-gone", is_active: false },
        ] as never,
        services: [],
        profiles: [
          profile,
          { ...profile, variant_id: "variant-gone" },
        ] as never,
      },
      {
        fetchDevice: vi.fn(),
        resolvePrice: vi.fn(async () => saved("15.00")),
      }
    )
    expect(inactiveUnit.attention).toMatch(/This unit is no longer/)
    expect(invoiceLineError(inactiveUnit)).toMatch(/no longer available/)

    // An active pack replaces it: only the new pack price is still needed.
    const repacked = withInvoicePack(inactiveUnit, {
      id: "pack-new",
      symbol: "ctn",
    })
    expect(repacked.attention).toBeNull()
    expect(invoiceLineError(withEnteredInvoicePrice(repacked, "80"))).toBeNull()

    // The base unit replaces it: the base-unit saved price is resolved.
    const base = withInvoicePack(inactiveUnit, null)
    expect(base.attention).toBeNull()
    expect(base.price_source).toBeNull()
    const priced = withBaseUnitPrice(base, saved("15.00"))
    expect(priced).toMatchObject({
      unit_price: "15.00",
      price_basis: "15.00",
      price_source: saved("15.00"),
      price_overridden: false,
      price_needs_confirmation: false,
    })
    expect(invoiceLineError(priced)).toBeNull()
    // A price typed meanwhile, or a pack chosen again, is never replaced.
    expect(
      withBaseUnitPrice({ ...base, unit_price: "14" }, saved("15.00"))
        .unit_price
    ).toBe("14")
    expect(withBaseUnitPrice(repacked, saved("15.00"))).toBe(repacked)

    // Attention about the item itself stays after a unit change.
    expect(inactiveItem.attention).toMatch(/item is inactive/)
    expect(withInvoicePack(inactiveItem, null).attention).toMatch(
      /item is inactive/
    )
    expect(
      withInvoicePack(inactiveItem, { id: "pack-new", symbol: "ctn" }).attention
    ).toMatch(/item is inactive/)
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
