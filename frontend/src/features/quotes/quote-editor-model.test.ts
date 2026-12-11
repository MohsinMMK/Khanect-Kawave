import { describe, expect, it } from "vite-plus/test"
import type { ResolvedPrice, SalesWorkItem, SalesWorkLine } from "@/lib/types"
import {
  applyCustomerPrices,
  differsFromCurrentPrice,
  editorDraftFromWork,
  editorLineError,
  emptyEditorDraft,
  quoteDraftPayload,
  lineUnitPriceEditable,
  linesFollowingCustomerPrice,
  withCurrentPrices,
  withEnteredPrice,
  type EditorLine,
} from "./quote-editor-model"
import type { StockItemCatalog } from "./quote-lines"

const NO_CATALOG: StockItemCatalog = {
  variantById: new Map(),
  loaded: true,
}

function savedLine(overrides: Partial<SalesWorkLine> = {}): SalesWorkLine {
  return {
    id: "line-1",
    line_no: 1,
    kind: "accessory",
    device_id: null,
    variant_id: "variant-1",
    service_id: null,
    product_name: "Cable",
    item_name: "USB-C",
    sku: "CABLE-1",
    base_unit_symbol: "pc",
    quantity: "1.0000",
    unit_price: "10.00",
    line_amount: "10.00",
    fulfilled_quantity: "0.0000",
    remaining_quantity: "1.0000",
    current_unit_price: "10.00",
    price_changed: false,
    available: true,
    availability_reason: null,
    ...overrides,
  }
}

function workWith(lines: SalesWorkLine[]): SalesWorkItem {
  return {
    id: "work-1",
    work_number: "QT-1",
    kind: "quotation",
    status: "draft",
    version: 1,
    party_id: null,
    party_name: null,
    memo: "",
    warranty_policy_id: null,
    total: "0.00",
    non_reserving: true,
    has_price_changes: false,
    has_availability_changes: false,
    revalidation_token: "t",
    refresh_revalidation_token: "r",
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
    issued_at: null,
    accepted_at: null,
    cancelled_at: null,
    fulfillments: [],
    lines,
  }
}

function price(value: string | null): ResolvedPrice {
  return {
    price: value,
    source_type: value ? "price_group" : "manual",
    source_label: "Group",
    price_group_id: null,
  }
}

describe("editorDraftFromWork", () => {
  it("preserves the kind and content of an earlier held sale, but normalizes old new-held links while preserving new sales orders", () => {
    const work = {
      ...workWith([savedLine()]),
      kind: "held_cart" as const,
      memo: "Keep this note",
      warranty_policy_id: "warranty-1",
    }
    const draft = editorDraftFromWork(work)
    expect(draft.kind).toBe("held_cart")
    expect(quoteDraftPayload(draft)).toMatchObject({
      kind: "held_cart",
      memo: "Keep this note",
      warranty_policy_id: "warranty-1",
      lines: [{ id: "line-1", quantity: "1.0000", unit_price: "10.00" }],
    })
    expect(emptyEditorDraft("held_cart", "customer")).toEqual({
      kind: "quotation",
      party_id: "customer",
      memo: "",
      warranty_policy_id: null,
      valid_until: null,
      terms: null,
      customer_reference: null,
      title: null,
      appearance: null,
      lines: [],
    })
    expect(emptyEditorDraft("sales_order", null).kind).toBe("sales_order")
  })
  it("loads and saves the quote offer kept on the draft", () => {
    const draft = editorDraftFromWork({
      ...workWith([savedLine()]),
      valid_until: "2026-11-02",
      terms: "",
      customer_reference: "PO-7",
    })
    expect(quoteDraftPayload(draft)).toMatchObject({
      valid_until: "2026-11-02",
      terms: "",
      customer_reference: "PO-7",
    })
    // An older record without the fields follows the settings.
    expect(quoteDraftPayload(editorDraftFromWork(workWith([])))).toMatchObject({
      valid_until: null,
      terms: null,
      customer_reference: null,
    })
  })
  it("restores the customer-price link of a saved device line and records a saved line without a configured price as staff-entered", () => {
    const [device] = editorDraftFromWork(
      workWith([
        savedLine({
          id: "line-device",
          kind: "device",
          device_id: "device-7",
          variant_id: "variant-phone",
          unit_price: "3000.00",
          current_unit_price: "3000.00",
        }),
      ])
    ).lines
    expect(device.price_ref).toEqual({ kind: "variant", id: "variant-phone" })
    expect(device.configured_price).toBe("3000.00")
    expect(device.price_overridden).toBe(false)
    expect(linesFollowingCustomerPrice([device], true)).toEqual([device])

    const [line] = editorDraftFromWork(
      workWith([savedLine({ current_unit_price: null })])
    ).lines
    expect(line.configured_price).toBeNull()
    expect(line.price_overridden).toBe(true)
    expect(linesFollowingCustomerPrice([line], true)).toEqual([])
    // A cashier's entered price is resolved again for a new customer.
    expect(linesFollowingCustomerPrice([line], false)).toEqual([line])
  })
})

describe("applyCustomerPrices", () => {
  const [base] = editorDraftFromWork(workWith([savedLine()])).lines

  it("applies a resolved price only while the line's pricing is unchanged, else keeps it", () => {
    const requested = linesFollowingCustomerPrice([base], true)
    const results = new Map(
      requested.map((line) => [
        line.local_id,
        { basis: line, resolved: price("8.00") },
      ])
    )
    expect(applyCustomerPrices([base], results)[0]).toMatchObject({
      unit_price: "8.00",
      configured_price: "8.00",
      price_overridden: false,
    })

    const edited = withEnteredPrice(base, "9.50")
    expect(applyCustomerPrices([edited], results)[0]).toBe(edited)
    const packed: EditorLine = { ...base, pack_version_id: "pack-1" }
    expect(applyCustomerPrices([packed], results)[0]).toBe(packed)

    // The price stays when the new customer has none configured.
    const none = new Map([
      [base.local_id, { basis: base, resolved: price(null) }],
    ])
    expect(applyCustomerPrices([base], none)[0]).toMatchObject({
      unit_price: "10.00",
      configured_price: null,
      price_overridden: false,
    })
  })
})

describe("cashier pricing", () => {
  const [base] = editorDraftFromWork(workWith([savedLine()])).lines
  const firstPrice = withEnteredPrice(
    { ...base, configured_price: null },
    "4.00"
  )

  it("replaces a cashier's first price only when the new customer has a configured price", () => {
    const results = new Map([
      [firstPrice.local_id, { basis: firstPrice, resolved: price("8.00") }],
    ])
    expect(applyCustomerPrices([firstPrice], results)[0]).toMatchObject({
      unit_price: "8.00",
      configured_price: "8.00",
      price_overridden: false,
    })
    // It stays when the new customer has none.
    const none = new Map([
      [firstPrice.local_id, { basis: firstPrice, resolved: price(null) }],
    ])
    expect(applyCustomerPrices([firstPrice], none)[0]).toMatchObject({
      unit_price: "4.00",
      configured_price: null,
      price_overridden: true,
    })
  })

  it("moves stale saved prices to the current price only for cashiers", () => {
    const [stale] = editorDraftFromWork(
      workWith([
        savedLine({ unit_price: "10.00", current_unit_price: "12.00" }),
      ])
    ).lines
    expect(differsFromCurrentPrice(stale)).toBe(true)
    const packed: EditorLine = { ...stale, pack_version_id: "pack-1" }
    const unpriced = withEnteredPrice(
      { ...base, configured_price: null },
      "3.00"
    )

    const cashier = withCurrentPrices([stale, packed, unpriced, base], false)
    expect(cashier.adopted).toBe(1)
    expect(cashier.lines[0]).toMatchObject({
      unit_price: "12.00",
      price_overridden: false,
    })
    expect(cashier.lines.slice(1)).toEqual([packed, unpriced, base])

    const owner = withCurrentPrices([stale], true)
    expect(owner.adopted).toBe(0)
    expect(owner.lines).toEqual([stale])
  })
})

describe("lineUnitPriceEditable", () => {
  const [line] = editorDraftFromWork(workWith([savedLine()])).lines

  it("lets owners and accountants override any price, a cashier only a first price", () => {
    expect(lineUnitPriceEditable(line, true)).toBe(true)
    expect(lineUnitPriceEditable(line, false)).toBe(false)
    const unpriced = { ...line, configured_price: null }
    expect(lineUnitPriceEditable(unpriced, false)).toBe(true)
    expect(
      lineUnitPriceEditable(withEnteredPrice(unpriced, "4.00"), false)
    ).toBe(true)
    expect(
      lineUnitPriceEditable({ ...unpriced, pack_version_id: "pack-1" }, false)
    ).toBe(false)
  })
})

describe("editorLineError", () => {
  const [line] = editorDraftFromWork(
    workWith([
      savedLine({ kind: "service", variant_id: null, service_id: "s-1" }),
    ])
  ).lines

  it("uses the server's money and quantity precision", () => {
    expect(editorLineError(line, NO_CATALOG)).toBeNull()
    expect(
      editorLineError({ ...line, unit_price: "10.001" }, NO_CATALOG)
    ).toMatch(/up to 2 decimals/)
    expect(
      editorLineError({ ...line, quantity: "1.00001" }, NO_CATALOG)
    ).toMatch(/up to 4 decimals/)
  })
})
