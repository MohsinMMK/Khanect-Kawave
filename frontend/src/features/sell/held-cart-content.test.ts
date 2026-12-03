import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it, vi } from "vite-plus/test"
import { heldCartContent, resumeHeldCart } from "./held-cart-content"
import { EMPTY_SETTLEMENT } from "@/lib/settlement"
import type { CartLine } from "./sell-cart"
import { prepareAccessoryLine } from "./sale-item-lookup"
import type {
  CashSessionView,
  PosHeldCartView,
  Product,
  Variant,
} from "@/lib/types"
import {
  fetchCashSessions,
  fetchServices,
  fetchProducts,
  fetchVariants,
  fetchVariantUnitProfiles,
  resolvePrice,
  fetchDevice,
  validateCatalogConversion,
} from "@/lib/api"
vi.mock("@/lib/api", () => ({
  fetchCashSessions: vi.fn(),
  fetchProducts: vi.fn(async () => []),
  fetchServices: vi.fn(),
  fetchVariants: vi.fn(),
  fetchVariantUnitProfiles: vi.fn(),
  resolvePrice: vi.fn(),
  fetchDevice: vi.fn(),
  validateCatalogConversion: vi.fn(),
}))
const line: CartLine = {
  key: "service",
  kind: "service",
  service_id: "setup",
  label: "Setup",
  unit_price: "50.00",
  price_source: {
    price: "50.00",
    source_type: "base",
    source_label: "Base",
    price_group_id: null,
  },
  price_overridden: false,
  price_needs_confirmation: false,
  discount_percent: "10",
}
const fields = {
  lines: [line],
  partyId: "customer",
  memo: "Memo",
  discount: "2.00",
  manualDiscountReason: "Reason",
  warrantyId: "policy",
  settlement: {
    ...EMPTY_SETTLEMENT,
    cash: "20.00",
    card: "25.00",
    terminal_reference: "REF",
    cash_session_id: "closed",
  },
}
describe("held content boundaries and fresh resume", () => {
  it("round trips Sell's single service line with or without a quantity", async () => {
    for (const quantity of [undefined, "1"]) {
      vi.mocked(fetchVariants).mockResolvedValue([])
      vi.mocked(fetchVariantUnitProfiles).mockResolvedValue([])
      vi.mocked(fetchCashSessions).mockResolvedValue([])
      vi.mocked(fetchServices).mockResolvedValue([
        {
          id: "setup",
          name: "Setup",
          is_active: true,
          notes: "",
          base_selling_price: "50.00",
        },
      ])
      vi.mocked(resolvePrice).mockResolvedValue(line.price_source)
      const content = heldCartContent(fields)
      expect(content.lines[0]).not.toHaveProperty("quantity")
      if (quantity) content.lines[0]!.quantity = quantity
      const resumed = await resumeHeldCart(
        { content } as PosHeldCartView,
        new QueryClient()
      )
      expect(resumed.lines[0]).toMatchObject({
        kind: "service",
        service_id: "setup",
        unit_price: "50.00",
      })
      expect(resumed.lines[0]).not.toHaveProperty("quantity")
      expect(
        heldCartContent({ ...fields, lines: resumed.lines }).lines
      ).toEqual(heldCartContent(fields).lines)
    }
  })
  it("keeps a table and guests only on dine in", () => {
    const takeaway = heldCartContent({
      ...fields,
      orderType: "takeaway",
      tableLabel: "4",
      guests: 2,
    })
    expect(takeaway).not.toHaveProperty("table_label")
    expect(takeaway).not.toHaveProperty("guests")
  })
  it("keeps a removed service charge and a typed tip", () => {
    expect(heldCartContent(fields)).not.toHaveProperty("service_charge_off")
    expect(heldCartContent({ ...fields, tip: "0" })).not.toHaveProperty("tip")
    expect(
      heldCartContent({ ...fields, serviceChargeOff: true, tip: "5" })
    ).toMatchObject({ service_charge_off: true, tip: "5.00" })
  })
  it("keeps the order type, table and kitchen notes only when set", async () => {
    expect(heldCartContent(fields)).not.toHaveProperty("order_type")
    expect(heldCartContent(fields)).not.toHaveProperty("table_label")
    expect(heldCartContent(fields).lines[0]).not.toHaveProperty("note")
    const content = heldCartContent({
      ...fields,
      lines: [{ ...line, note: "  Extra hot " }],
      orderType: "dine_in",
      tableLabel: " Terrace 4 ",
    })
    expect(content).toMatchObject({
      order_type: "dine_in",
      table_label: "Terrace 4",
    })
    expect(content).not.toHaveProperty("guests")
    expect(
      heldCartContent({ ...fields, orderType: "dine_in", guests: 3 })
    ).toMatchObject({ guests: 3 })
    expect(content.lines[0]).toMatchObject({ note: "Extra hot" })
    expect(
      heldCartContent({
        ...fields,
        lines: [{ ...line, note: "   " }],
        orderType: "",
        tableLabel: "  ",
      })
    ).not.toHaveProperty("table_label")
    vi.mocked(fetchVariants).mockResolvedValue([])
    vi.mocked(fetchVariantUnitProfiles).mockResolvedValue([])
    vi.mocked(fetchCashSessions).mockResolvedValue([])
    vi.mocked(fetchServices).mockResolvedValue([
      {
        id: "setup",
        name: "Setup",
        is_active: true,
        notes: "",
        base_selling_price: "50.00",
      },
    ])
    vi.mocked(resolvePrice).mockResolvedValue(line.price_source)
    const resumed = await resumeHeldCart(
      { content } as PosHeldCartView,
      new QueryClient()
    )
    expect(resumed.lines[0]).toMatchObject({
      key: "service",
      note: "Extra hot",
    })
  })
  it("handles each saved till intent against the open tills", async () => {
    for (const { savedId, openIds, selected, needsSelection, warning } of [
      {
        savedId: null,
        openIds: [],
        selected: "",
        needsSelection: false,
        warning: false,
      },
      {
        savedId: null,
        openIds: ["one"],
        selected: "one",
        needsSelection: false,
        warning: false,
      },
      {
        savedId: "two",
        openIds: ["two"],
        selected: "two",
        needsSelection: false,
        warning: false,
      },
      {
        savedId: "closed",
        openIds: ["one"],
        selected: "",
        needsSelection: true,
        warning: true,
      },
      {
        savedId: "missing",
        openIds: [],
        selected: "",
        needsSelection: true,
        warning: true,
      },
    ]) {
      vi.mocked(fetchVariants).mockResolvedValue([])
      vi.mocked(fetchServices).mockResolvedValue([])
      vi.mocked(fetchVariantUnitProfiles).mockResolvedValue([])
      const till: CashSessionView = {
        id: "closed",
        status: "closed",
        opened_by_user_id: "owner",
        opened_at: "2026-10-09T22:50:00Z",
        closed_at: null,
        opening_cash: "100.00",
        counted_cash: null,
        expected_cash: null,
        variance_amount: null,
        notes: "",
      }
      vi.mocked(fetchCashSessions).mockResolvedValue([
        till,
        ...openIds.map((id) => ({ ...till, id, status: "open" })),
      ])
      const content = heldCartContent({ ...fields, lines: [] })
      content.tender_intent = [
        { method: "cash", amount: "20.00", cash_session_id: savedId },
      ]
      const result = await resumeHeldCart(
        { content } as PosHeldCartView,
        new QueryClient()
      )
      expect(result.settlement.cash_session_id).toBe(selected)
      expect(result.tillNeedsSelection).toBe(needsSelection)
      expect(result.savedTillUnavailable).toBe(warning)
    }
  })

  it("restores the search label for a quantity line with or without a pack", async () => {
    for (const pack of [false, true]) {
      const variant: Variant = {
        id: "cable",
        product_id: "product",
        sku: "DEMO-007",
        name: "1 metre",
        tracking_mode: "quantity",
        is_active: true,
        base_selling_price: "50.00",
        base_unit_symbol: "m",
        barcode: null,
        trim_id: null,
        trim_name: null,
        condition_default: "new",
        required_identifier_kind: null,
      }
      vi.mocked(fetchVariants).mockResolvedValue([variant])
      vi.mocked(fetchProducts).mockResolvedValueOnce([
        { id: "product", name: "Cable" } as Product,
      ])
      vi.mocked(fetchServices).mockResolvedValue([])
      vi.mocked(fetchVariantUnitProfiles).mockResolvedValue([])
      vi.mocked(fetchCashSessions).mockResolvedValue([])
      vi.mocked(resolvePrice).mockResolvedValue(line.price_source)
      const added = await prepareAccessoryLine({
        variantId: variant.id,
        packVersionId: undefined,
        quantity: "1",
        enteredPrice: "50.00",
        customerId: "",
        canOverridePrice: true,
        variant,
        title: "Cable · 1 metre",
        stockPrecisionClass: "measured",
        packSymbol: undefined,
        key: "cable",
      })
      const content = heldCartContent({ ...fields, lines: [added.line] })
      if (pack) content.lines[0]!.pack_version_id = "unavailable-pack"
      const result = await resumeHeldCart(
        { content } as PosHeldCartView,
        new QueryClient()
      )
      expect(result.lines[0]?.label).toBe(added.line.label)
      expect(result.lines[0]?.label).toBe("Cable · 1 metre")
      expect(result.lines[0]).toMatchObject({ item_code: "DEMO-007" })
      if (pack) expect(validateCatalogConversion).not.toHaveBeenCalled()
    }
  })

  it("persists only allowed working state and flags a service saved twice", async () => {
    const content = heldCartContent({
      ...fields,
      plannedMethod: "bank",
      plannedAmount: "3.00",
    })
    expect(content).toEqual({
      schema_version: 1,
      party_id: "customer",
      memo: "Memo",
      discount_amount: "2.00",
      manual_discount_reason: "Reason",
      warranty_policy_id: "policy",
      lines: [
        {
          client_line_id: "service",
          kind: "service",
          service_id: "setup",
          unit_price: "50.00",
          discount_percent: "10",
        },
      ],
      tender_intent: [
        { method: "cash", amount: "20.00", cash_session_id: "closed" },
        { method: "card_terminal", amount: "25.00", terminal_reference: "REF" },
        { method: "bank_transfer", amount: "3.00" },
      ],
    })
    for (const forbidden of [
      "cash_received",
      "received",
      "change",
      "period_id",
      "effective_date",
      "location_id",
      "promotion_preview_token",
      "credit_override_reason",
    ])
      expect(JSON.stringify(content)).not.toContain(forbidden)
    vi.mocked(fetchVariants).mockResolvedValue([])
    vi.mocked(fetchVariantUnitProfiles).mockResolvedValue([])
    vi.mocked(fetchCashSessions).mockResolvedValue([])
    vi.mocked(fetchServices).mockResolvedValue([
      {
        id: "setup",
        name: "Setup",
        is_active: true,
        notes: "",
        base_selling_price: "50.00",
      },
    ])
    vi.mocked(resolvePrice).mockResolvedValue(line.price_source)
    const twice = heldCartContent(fields)
    twice.lines.push({ ...twice.lines[0]!, client_line_id: "service-2" })
    const result = await resumeHeldCart(
      { content: twice } as PosHeldCartView,
      new QueryClient()
    )
    expect(result.lines).toHaveLength(2)
    expect(result.lines[0]?.attention).toBeFalsy()
    expect(result.lines[1]).toMatchObject({
      attention: expect.stringContaining("more than once"),
      repeated_attention: true,
    })
  })
  it("keeps inactive and sold items visible and drops a closed till", async () => {
    vi.mocked(fetchVariants).mockResolvedValue([])
    vi.mocked(fetchVariantUnitProfiles).mockResolvedValue([])
    vi.mocked(fetchServices).mockResolvedValue([
      {
        id: "setup",
        name: "Current setup title",
        is_active: false,
        notes: "",
        base_selling_price: "55.00",
      },
    ])
    vi.mocked(fetchCashSessions).mockResolvedValue([])
    vi.mocked(resolvePrice).mockResolvedValue({
      price: "55.00",
      source_type: "base",
      source_label: "Base",
      price_group_id: null,
    })
    vi.mocked(fetchDevice).mockResolvedValue({
      id: "device",
      variant_id: "phone",
      product_name: "Phone",
      product_brand: "",
      variant_name: "Black",
      sku: "PHONE-BLK",
      status: "sold",
      identifiers: [
        {
          id: "identifier",
          identifier_type: "imei",
          value: "123",
          manufacturer_scope: null,
        },
      ],
      condition_at_acquisition: "new",
      acquisition_cost: null,
      current_cost: null,
      notes: "",
      warranties: [],
    })
    const content = heldCartContent(fields)
    content.lines.push({
      client_line_id: "device",
      kind: "device",
      device_id: "device",
      unit_price: "50.00",
    })
    const cart = { content } as PosHeldCartView
    const result = await resumeHeldCart(cart, new QueryClient())
    expect(result.lines).toHaveLength(2)
    expect(result.lines[0]).toMatchObject({
      label: "Current setup title",
      attention: "This service is inactive. Remove the line.",
      price_needs_confirmation: true,
    })
    expect(result.lines[1]?.attention).toContain("sold")
    expect(result.settlement.cash_session_id).toBe("")
    expect(result.tillNeedsSelection).toBe(true)
    expect(result.payments).toHaveLength(2)
    expect(result.settlement).not.toHaveProperty("received")
  })
  it("restores zero and absent intent as unapplied payments and keeps the intended method", async () => {
    vi.mocked(fetchVariants).mockResolvedValue([])
    vi.mocked(fetchVariantUnitProfiles).mockResolvedValue([])
    vi.mocked(fetchServices).mockResolvedValue([
      {
        id: "setup",
        name: "Setup",
        is_active: true,
        notes: "",
        base_selling_price: "50.00",
      },
    ])
    vi.mocked(fetchCashSessions).mockResolvedValue([])
    vi.mocked(resolvePrice).mockResolvedValue(line.price_source)
    const content = heldCartContent(fields)
    content.tender_intent = [
      { method: "cash", amount: "0.00" },
      { method: "card_terminal", amount: null, terminal_reference: "REF" },
    ]
    const result = await resumeHeldCart(
      { content } as PosHeldCartView,
      new QueryClient()
    )
    expect(result.settlement.cash).toBe("")
    expect(result.settlement.card).toBe("")
    expect(result.settlement.terminal_reference).toBe("REF")
    expect(result.payments).toEqual([])
    expect(result.nextMethod).toBe("card")
  })
})
