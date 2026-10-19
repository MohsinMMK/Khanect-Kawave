import { describe, expect, it } from "vite-plus/test"
import { EMPTY_SETTLEMENT } from "@/lib/settlement"
import type {
  DeviceView,
  SalesWorkItem,
  SalesWorkLine,
  Variant,
} from "@/lib/types"
import {
  blankLine,
  deviceLabel,
  draftLinesFromWork,
  draftLinesPayload,
  draftValid,
  fulfillmentSettlementMatches,
  fulfillmentTotal,
  fulfillmentValid,
  kindLabel,
  quotableVariantsById,
  statusLabel,
  stockItemPrerequisite,
  type DraftLine,
  type StockItemCatalog,
} from "./quote-lines"

const variant = {
  id: "variant-1",
  name: "Cable",
  sku: "CABLE",
  base_unit_id: "unit-each",
  is_active: true,
} as Variant

function catalog(loaded = true): StockItemCatalog {
  return { variantById: new Map([[variant.id, variant]]), loaded }
}

const stockLine: DraftLine = {
  local_id: "l1",
  kind: "accessory",
  variant_id: "variant-1",
  quantity: "2",
  unit_price: "5.00",
}

function workLine(overrides: Partial<SalesWorkLine> = {}): SalesWorkLine {
  return {
    id: "line-1",
    line_no: 1,
    kind: "accessory",
    variant_id: "variant-1",
    product_name: null,
    item_name: "Cable",
    sku: "CABLE",
    base_unit_symbol: "ea",
    quantity: "4.0000",
    unit_price: "10.00",
    line_amount: "40.00",
    fulfilled_quantity: "0.0000",
    remaining_quantity: "4.0000",
    current_unit_price: "10.00",
    price_changed: false,
    available: true,
    availability_reason: null,
    ...overrides,
  }
}

function work(lines: SalesWorkLine[], partyId: string | null = null) {
  return { id: "work-1", party_id: partyId, lines } as SalesWorkItem
}

describe("labels", () => {
  it("names kinds, detail statuses and devices", () => {
    expect(kindLabel("held_cart")).toBe("Held sale")
    expect(kindLabel("quotation")).toBe("Quote")
    expect(kindLabel("sales_order")).toBe("Sales order")
    expect(statusLabel("partially_fulfilled")).toBe("Partly invoiced")
    expect(statusLabel("draft")).toBe("Draft")
    // A device shows its variant and first identifier.
    const device = {
      id: "abcdef123456",
      variant_id: "variant-1",
      identifiers: [{ value: "356000000000001" }],
    } as DeviceView
    expect(deviceLabel(device, new Map([["variant-1", "Phone"]]))).toBe(
      "Phone · 356000000000001"
    )
    expect(deviceLabel({ ...device, identifiers: [] }, new Map())).toBe(
      "Device · No IMEI or serial number"
    )
  })
})

describe("draft lines", () => {
  it("starts blank and round-trips saved lines without the client key", () => {
    expect(blankLine()).toMatchObject({
      kind: "accessory",
      variant_id: "",
      quantity: "1",
      unit_price: "",
    })
    const lines = draftLinesFromWork(
      work([workLine({ transaction_quantity: "2", pack_version_id: "pack" })])
    )
    expect(lines[0]).toMatchObject({
      local_id: "line-1",
      id: "line-1",
      quantity: "2",
      pack_version_id: "pack",
    })
    expect(draftLinesPayload(lines)[0]).not.toHaveProperty("local_id")
  })

  it("offers only items the server accepts on a quote", () => {
    const product = {
      ...variant,
      product_id: "product-1",
      tracking_mode: "quantity",
    }
    const quotable = quotableVariantsById(
      [
        { ...product, id: "ok" },
        { ...product, id: "inactive-item", is_active: false },
        { ...product, id: "serial", tracking_mode: "serial" },
        { ...product, id: "inactive-product", product_id: "product-2" },
        { ...product, id: "unknown-product", product_id: "product-3" },
      ],
      [
        { id: "product-1", is_active: true },
        { id: "product-2", is_active: false },
      ]
    )
    expect([...quotable.keys()]).toEqual(["ok", "unknown-product"])
  })

  it("quotes any item still for sale, with or without a unit, like a sale", () => {
    expect(stockItemPrerequisite(stockLine, catalog())).toBeNull()
    expect(
      stockItemPrerequisite({ ...stockLine, variant_id: "gone" }, catalog())
    ).toMatch(/no longer for sale/)
    expect(
      stockItemPrerequisite(
        { ...stockLine, variant_id: "gone" },
        catalog(false)
      )
    ).toBeNull()
    expect(
      stockItemPrerequisite(stockLine, {
        ...catalog(),
        variantById: new Map([
          [variant.id, { ...variant, base_unit_id: null }],
        ]),
      })
    ).toBeNull()
    expect(
      stockItemPrerequisite(
        { ...stockLine, kind: "service", service_id: "s" },
        catalog()
      )
    ).toBeNull()
  })

  it("requires an item, positive quantity and price, and a loaded item list", () => {
    expect(draftValid([stockLine], catalog())).toBe(true)
    expect(draftValid([], catalog())).toBe(false)
    expect(draftValid([{ ...stockLine, unit_price: "0" }], catalog())).toBe(
      false
    )
    expect(draftValid([{ ...stockLine, quantity: "" }], catalog())).toBe(false)
    expect(draftValid([{ ...stockLine, unit_price: "10.50" }], catalog())).toBe(
      true
    )
    expect(draftValid([{ ...stockLine, quantity: "1.2500" }], catalog())).toBe(
      true
    )
    expect(
      draftValid([{ ...stockLine, unit_price: "10.001" }], catalog())
    ).toBe(false)
    expect(draftValid([{ ...stockLine, unit_price: "1e2" }], catalog())).toBe(
      false
    )
    expect(draftValid([{ ...stockLine, quantity: "1.00001" }], catalog())).toBe(
      false
    )
    expect(draftValid([{ ...stockLine, quantity: "1e1" }], catalog())).toBe(
      false
    )
    expect(
      draftValid(
        [
          {
            ...stockLine,
            kind: "device",
            device_id: "device-1",
            variant_id: null,
            quantity: "2",
          },
        ],
        catalog()
      )
    ).toBe(false)
    expect(draftValid([stockLine], catalog(false))).toBe(false)
    expect(
      draftValid(
        [{ ...stockLine, kind: "service", service_id: "s", variant_id: null }],
        catalog(false)
      )
    ).toBe(true)
  })
})

describe("fulfillment", () => {
  it("allocates frozen net, gross or legacy per-movement value", () => {
    const selected = work([
      workLine({ id: "net", remaining_net_entitlement: "36.00" }),
      workLine({ id: "gross", remaining_amount: "40.00" }),
      workLine({ id: "legacy", fulfillment_value_mode: "legacy_per_movement" }),
    ])
    expect(fulfillmentTotal(selected, { net: "1" })).toBe("9.00")
    expect(fulfillmentTotal(selected, { gross: "2" })).toBe("20.00")
    expect(fulfillmentTotal(selected, { legacy: "3" })).toBe("30.00")
    expect(
      fulfillmentTotal(selected, { net: "1", gross: "0", legacy: "x" })
    ).toBe("9.00")
    expect(fulfillmentTotal(null, {})).toBe("0.00")
  })

  it("requires a period, a positive bounded quantity and valid settlement", () => {
    const selected = work([workLine()])
    const settlement = { ...EMPTY_SETTLEMENT, cash: "10" }
    const base = {
      selected,
      periodId: "period-1",
      quantities: { "line-1": "1" },
      settlement,
      total: "10.00",
    }
    expect(fulfillmentValid(base)).toBe(true)
    expect(fulfillmentSettlementMatches(selected, settlement, "10.00")).toBe(
      true
    )
    expect(fulfillmentValid({ ...base, periodId: "" })).toBe(false)
    expect(fulfillmentValid({ ...base, quantities: { "line-1": "5" } })).toBe(
      false
    )
    expect(fulfillmentValid({ ...base, quantities: {} })).toBe(false)
    expect(
      fulfillmentValid({ ...base, settlement: EMPTY_SETTLEMENT, total: "0.00" })
    ).toBe(true)
  })
})
