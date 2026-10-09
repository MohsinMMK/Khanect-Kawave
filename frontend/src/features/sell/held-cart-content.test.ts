import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it, vi } from "vite-plus/test"
import { heldCartContent, resumeHeldCart } from "./held-cart-content"
import { EMPTY_SETTLEMENT } from "@/lib/settlement"
import type { CartLine } from "./sell-cart"
import type { PosHeldCartView } from "@/lib/types"
import {
  fetchCashSessions,
  fetchServices,
  fetchVariants,
  fetchVariantUnitProfiles,
  resolvePrice,
  fetchDevice,
} from "@/lib/api"
vi.mock("@/lib/api", () => ({
  fetchCashSessions: vi.fn(),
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
  it("persists only allowed working state and incomplete planned intent", () => {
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
