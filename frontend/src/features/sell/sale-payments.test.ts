import { describe, expect, it } from "vite-plus/test"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  type SettlementDraft,
} from "@/lib/settlement"
import { buildSaleCommand } from "./sale-lines"
import {
  applySalePayment,
  remainingSaleBalance,
  saleCashChange,
  saleTillLabel,
  saleTillOptionLabel,
} from "./sale-payments"
import type { CashSessionView } from "@/lib/types"

function command(draft: SettlementDraft) {
  return buildSaleCommand({
    transactionDate: {},
    idempotencyKey: "si-same",
    periodId: "period",
    partyId: "customer",
    memo: "",
    discount: "0.00",
    warrantyPolicyId: "",
    promotionPreviewToken: "token",
    manualDiscountReason: "",
    creditOverrideReason: "",
    lines: [
      {
        key: "service",
        kind: "service",
        service_id: "service",
        label: "Setup",
        unit_price: "100.30",
        price_needs_confirmation: false,
        price_overridden: false,
        price_source: {
          price: "100.30",
          source_type: "base",
          source_label: "Base price",
          price_group_id: null,
        },
      },
    ],
    settlements: buildSettlements(draft, true),
  })
}

describe("Sale payment composition", () => {
  it("builds byte-identical split-payment bodies through the old fields and the running list", () => {
    const legacy: SettlementDraft = {
      cash: "20.30",
      card: "50.00",
      bank: "10.00",
      on_account: "20.00",
      terminal_reference: "REF-1",
      cash_session_id: "till-1",
    }
    let applied = {
      ...EMPTY_SETTLEMENT,
      terminal_reference: "REF-1",
      cash_session_id: "till-1",
    }
    for (const [method, amount] of [
      ["cash", "10.10"],
      ["card", "30"],
      ["cash", "10.20"],
      ["card", "20"],
      ["bank", "10"],
      ["on_account", "20"],
    ] as const) {
      applied = applySalePayment(applied, method, amount)!
    }
    expect(JSON.stringify(command(applied))).toBe(
      JSON.stringify(command(legacy))
    )
    expect(command(applied).settlements).toHaveLength(4)
    expect(remainingSaleBalance("100.30", applied)).toBe("0.00")
  })
  it("prefills an exact remaining balance and rejects invalid or nonpositive entries", () => {
    const draft = applySalePayment(EMPTY_SETTLEMENT, "cash", "0.10")!
    expect(remainingSaleBalance("0.30", draft)).toBe("0.20")
    expect(applySalePayment(draft, "cash", "0.201")).toBeNull()
    expect(applySalePayment(draft, "cash", "-1")).toBeNull()
    expect(applySalePayment(draft, "cash", "0")).toBeNull()
  })
  it("calculates received cash and change without floating-point rounding or changing payment", () => {
    expect(saleCashChange("100", "42.35")).toBe("57.65")
    expect(saleCashChange("10", "42.35")).toBe("-32.35")
    expect(saleCashChange("42.35", "42.35")).toBe("0.00")
    expect(saleCashChange("1.234", "0.20")).toBeNull()
  })
})

describe("Sale till labels", () => {
  const till = {
    id: "till-1",
    status: "open",
    opened_at: "2026-09-15T08:00:00Z",
    opening_cash: "200.00",
  } as CashSessionView

  it("names a till by when it opened, never its starting cash", () => {
    expect(saleTillLabel(till)).toBe("Till opened 15 Sept 2026, 11:00")
    expect(saleTillOptionLabel(till, [till])).toBe(
      "Till opened 15 Sept 2026, 11:00"
    )
  })

  it("adds starting cash only to tell apart tills opened in the same minute", () => {
    const twin = { ...till, id: "till-2", opening_cash: "300.00" }
    expect(saleTillOptionLabel(twin, [till, twin])).toBe(
      "Till opened 15 Sept 2026, 11:00 · starting cash QAR 300.00"
    )
  })
})
