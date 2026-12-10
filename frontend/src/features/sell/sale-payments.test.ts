import { describe, expect, it } from "vite-plus/test"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  type SettlementDraft,
} from "@/lib/settlement"
import { buildSaleCommand } from "./sale-lines"
import {
  applySalePayment,
  MANUAL_DISCOUNT_REPLACEMENT_DENIED_MESSAGE,
  manualDiscountReasonNeeded,
  manualDiscountReplacementError,
  pastDateSaleBlock,
  remainingSaleBalance,
  saleCashChange,
  salePaymentDraft,
  salePromotionRunning,
  saleSentReasons,
  saleTillLabel,
} from "./sale-payments"
import type { CashSessionView } from "@/lib/types"

describe("a past date on a sale", () => {
  const sale = {
    warrantiesOn: true,
    hasDevice: false,
    warrantyId: "",
    settlement: EMPTY_SETTLEMENT,
  }

  it("is refused for a warranty only while warranties are on", () => {
    for (const warranty of [{ hasDevice: true }, { warrantyId: "policy" }]) {
      expect(pastDateSaleBlock({ ...sale, ...warranty })).toMatch(/warranty/)
      expect(
        pastDateSaleBlock({ ...sale, ...warranty, warrantiesOn: false })
      ).toBeNull()
    }
    expect(pastDateSaleBlock(sale)).toBeNull()
  })

  it("is refused for till payments whatever the switch", () => {
    for (const warrantiesOn of [true, false])
      expect(
        pastDateSaleBlock({
          ...sale,
          warrantiesOn,
          settlement: { ...EMPTY_SETTLEMENT, cash: "10.00" },
        })
      ).toMatch(/bank transfer/)
  })
})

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

  it("names a till by when it opened", () => {
    expect(saleTillLabel(till)).toBe("Till opened 15 Sept 2026, 11:00")
  })
})

describe("Manual discount against a running promotion", () => {
  it("knows a promotion runs only from a positive preview discount", () => {
    expect(salePromotionRunning(undefined)).toBe(false)
    expect(salePromotionRunning({ discount: "0.00" })).toBe(false)
    expect(salePromotionRunning({ discount: "2.35" })).toBe(true)
  })

  it("refuses a replacing manual discount only for staff without price override", () => {
    const base = { discount: "5", promotionRunning: true }
    expect(
      manualDiscountReplacementError({ ...base, canOverridePrice: false })
    ).toBe(MANUAL_DISCOUNT_REPLACEMENT_DENIED_MESSAGE)
    expect(
      manualDiscountReplacementError({ ...base, canOverridePrice: true })
    ).toBeNull()
    // Without a promotion any staff member may give a manual discount.
    expect(
      manualDiscountReplacementError({
        discount: "5",
        promotionRunning: false,
        canOverridePrice: false,
      })
    ).toBeNull()
    expect(
      manualDiscountReplacementError({
        discount: "0.00",
        promotionRunning: true,
        canOverridePrice: false,
      })
    ).toBeNull()
  })

  it("asks for a reason only when a positive manual discount replaces a promotion", () => {
    expect(
      manualDiscountReasonNeeded({
        discount: "5",
        promotionRunning: true,
        canOverridePrice: true,
      })
    ).toBe(true)
    for (const state of [
      { discount: "0.00", promotionRunning: true, canOverridePrice: true },
      { discount: "", promotionRunning: true, canOverridePrice: true },
      { discount: "5", promotionRunning: false, canOverridePrice: true },
      { discount: "5", promotionRunning: true, canOverridePrice: false },
    ]) {
      expect(manualDiscountReasonNeeded(state)).toBe(false)
    }
  })

  it("sends a reason only while its field applies", () => {
    const typed = {
      manualDiscountReason: "price match",
      creditOverrideReason: "owner approved",
    }
    expect(
      saleSentReasons({
        ...typed,
        manualReasonNeeded: true,
        onAccount: "20.00",
        canGiveCreditReason: true,
      })
    ).toEqual(typed)
    expect(
      saleSentReasons({
        ...typed,
        manualReasonNeeded: false,
        onAccount: "",
        canGiveCreditReason: true,
      })
    ).toEqual({ manualDiscountReason: "", creditOverrideReason: "" })
    expect(
      saleSentReasons({
        ...typed,
        manualReasonNeeded: false,
        onAccount: "0.00",
        canGiveCreditReason: true,
      }).creditOverrideReason
    ).toBe("")
    expect(
      saleSentReasons({
        ...typed,
        manualReasonNeeded: false,
        onAccount: "20.00",
        canGiveCreditReason: false,
      }).creditOverrideReason
    ).toBe("")
  })

  it("leaves a hidden reason out of the sale command", () => {
    const hidden = saleSentReasons({
      manualDiscountReason: "price match",
      manualReasonNeeded: false,
      creditOverrideReason: "owner approved",
      onAccount: "",
      canGiveCreditReason: true,
    })
    const sent = buildSaleCommand({
      transactionDate: {},
      idempotencyKey: "si-hidden",
      periodId: "period",
      partyId: "",
      memo: "",
      discount: "0.00",
      warrantyPolicyId: "",
      promotionPreviewToken: null,
      ...hidden,
      lines: [],
      settlements: buildSettlements(EMPTY_SETTLEMENT, true),
    })
    expect(sent).not.toHaveProperty("manual_discount_reason")
    expect(sent).not.toHaveProperty("credit_override_reason")
  })
})

describe("salePaymentDraft", () => {
  const typed = {
    draftNet: "100.00",
    settlement: EMPTY_SETTLEMENT,
    nextPaymentAmount: null,
    paymentMethod: "cash" as const,
    cashReceived: "",
    checkoutStep: 1,
  }

  it("offers the whole balance as the next payment and posts it on review", () => {
    const draft = salePaymentDraft(typed)
    expect(draft.remainingBalance).toBe("100.00")
    expect(draft.nextAmount).toBe("100.00")
    expect(draft.canApplyPayment).toBe(true)
    expect(draft.pendingPayment).toEqual({ method: "cash", amount: "100.00" })
    expect(draft.postingSettlement.cash).toBe("100.00")
  })

  it("keeps the change from cash handed over", () => {
    const draft = salePaymentDraft({ ...typed, cashReceived: "120" })
    expect(draft.pendingPayment?.change).toBe("20.00")
  })

  it("holds a card payment without its terminal reference", () => {
    const draft = salePaymentDraft({ ...typed, paymentMethod: "card" })
    expect(draft.canApplyPayment).toBe(false)
    expect(draft.pendingPayment).toBeNull()
    expect(draft.paymentForReview).toBeNull()
    expect(draft.postingSettlement).toBe(EMPTY_SETTLEMENT)
  })

  it("posts the settlement as it is before review", () => {
    const draft = salePaymentDraft({ ...typed, checkoutStep: 0 })
    expect(draft.postingSettlement).toBe(EMPTY_SETTLEMENT)
  })
})
