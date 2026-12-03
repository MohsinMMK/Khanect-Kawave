import { describe, expect, it } from "vite-plus/test"
import { ApiRequestError } from "@/lib/http"
import { EMPTY_SETTLEMENT } from "@/lib/settlement"
import type { ResolvedPrice } from "@/lib/types"
import {
  buildSaleCommand,
  parseSaleGuests,
  saleService,
  clearResolvedRepeats,
  flagRepeatedLines,
  REPEATED_LINE_ATTENTION,
  cartPreviewKey,
  editedLinePrice,
  hasLineDiscounts,
  isStalePromotionPreview,
  lineAmount,
  lineDiscountAmount,
  promotionPreviewLines,
  saleCanPost,
  saleChargeAmounts,
  saleChargesInput,
  saleDraftGross,
  saleDraftNet,
  saleLineDiscountTotal,
  saleReviewItems,
  toSaleLineInputs,
  type CartLine,
} from "./sale-lines"

const savedPrice = (price: string | null): ResolvedPrice => ({
  price,
  source_type: "base",
  source_label: "Base price",
  price_group_id: null,
})

const device: CartLine = {
  key: "d1",
  kind: "device",
  device_id: "device-1",
  variant_id: "variant-phone",
  identifier: "356000000000001",
  label: "Phone",
  unit_price: "1000.00",
  price_source: savedPrice("1000.00"),
  price_overridden: false,
  price_needs_confirmation: false,
}
const accessory: CartLine = {
  key: "a1",
  kind: "accessory",
  variant_id: "variant-case",
  label: "CASE Case",
  quantity: "2",
  base_unit_symbol: "pc",
  stock_precision_class: "whole",
  unit_price: "15.50",
  price_source: savedPrice("15.50"),
  price_overridden: false,
  price_needs_confirmation: false,
}
const packAccessory: CartLine = {
  ...accessory,
  key: "a2",
  pack_version_id: "pack-1",
  transaction_unit_symbol: "box",
  conversion: {
    pack_version_id: "pack-1",
    transaction_quantity: "2",
    stock_quantity: "24",
    stock_precision_class: "whole",
  },
}
const service: CartLine = {
  key: "s1",
  kind: "service",
  service_id: "service-1",
  label: "Screen fitting",
  unit_price: "20.00",
  price_source: savedPrice("20.00"),
  price_overridden: false,
  price_needs_confirmation: false,
}

describe("line amounts and totals", () => {
  it("multiplies accessory quantity, keeps device/service prices and sums gross from zero", () => {
    expect(lineAmount(device)).toBe("1000.00")
    expect(lineAmount(accessory)).toBe("31.00")
    expect(lineAmount(service)).toBe("20.00")
    expect(lineAmount({ ...accessory, quantity: "not-a-number" })).toBeNull()
    expect(saleDraftGross([device, { ...accessory, quantity: "x" }])).toBeNull()
    expect(saleDraftGross([])).toBe("0.00")
    expect(saleDraftGross([device, accessory, service])).toBe("1051.00")
  })

  it("prefers a manual discount over the promotion net without stacking, and withholds net while the preview is unsettled or input is invalid", () => {
    const base = {
      gross: "100.00",
      promotionNet: "90.00",
      promotionPending: false,
      promotionError: false,
    }
    expect(saleDraftNet({ ...base, discount: "" })).toBe("90.00")
    expect(saleDraftNet({ ...base, discount: "5" })).toBe("95.00")
    expect(
      saleDraftNet({ ...base, discount: "0.00", promotionNet: undefined })
    ).toBe("100.00")
    const settled = { ...base, discount: "0.00" }
    expect(saleDraftNet({ ...settled, promotionPending: true })).toBeNull()
    expect(saleDraftNet({ ...settled, promotionError: true })).toBeNull()
    expect(saleDraftNet({ ...settled, gross: null })).toBeNull()
    expect(saleDraftNet({ ...settled, discount: "1.234" })).toBeNull()
  })

  it("keys previews by kind, item and amount", () => {
    expect(cartPreviewKey([device, service])).toBe(
      "device:variant-phone:1000.00|service:service-1:20.00"
    )
    expect(promotionPreviewLines([accessory, service])).toEqual([
      { item_kind: "variant", item_id: "variant-case", gross: "31.00" },
      { item_kind: "service", item_id: "service-1", gross: "20.00" },
    ])
  })
})

describe("editedLinePrice", () => {
  it("reviews a moved saved price, marks an override and keeps unresolved confirmation", () => {
    for (const [line, entered, saved, expected] of [
      // A moved saved price is adopted for explicit review when unchanged.
      [
        service,
        "20.00",
        "22.00",
        { unit_price: "22.00", price_overridden: false },
      ],
      // An entered difference is an override needing confirmation.
      [
        service,
        "18.00",
        "20.00",
        { unit_price: "18.00", price_overridden: true },
      ],
      // Nothing moved: the unresolved confirmation stays.
      [
        { ...service, price_needs_confirmation: true },
        "20",
        "20.00",
        { unit_price: "20", price_overridden: false },
      ],
    ] as const) {
      expect(editedLinePrice(line, entered, savedPrice(saved))).toEqual({
        ...expected,
        price_needs_confirmation: true,
      })
    }
  })
})

describe("sale command", () => {
  it("maps cart lines to canonical sale inputs", () => {
    expect(toSaleLineInputs([device, packAccessory, service])).toEqual([
      { kind: "device", device_id: "device-1", unit_price: "1000.00" },
      {
        kind: "accessory",
        variant_id: "variant-case",
        quantity: "2",
        unit_price: "15.50",
        pack_version_id: "pack-1",
      },
      { kind: "service", service_id: "service-1", unit_price: "20.00" },
    ])
    expect(toSaleLineInputs([accessory])[0]).not.toHaveProperty(
      "pack_version_id"
    )
  })

  it("sends kitchen notes only for a table-service sale", () => {
    const noted = { ...accessory, note: " no sugar " }
    expect(toSaleLineInputs([noted])[0]).not.toHaveProperty("note")
    expect(
      toSaleLineInputs([noted, { ...service, note: "x" }], {
        kitchenNotes: true,
      }).map((line) => line.note)
    ).toEqual(["no sugar", undefined])
  })

  const commandInput = {
    transactionDate: {},
    idempotencyKey: "si-1",
    periodId: "period-1",
    partyId: "",
    memo: "",
    discount: " 5 ",
    warrantyPolicyId: "",
    promotionPreviewToken: "token-1",
    manualDiscountReason: "  ",
    creditOverrideReason: " owner approved ",
    lines: [device],
    settlements: [{ method: "cash", amount: "995.00", cash_session_id: null }],
  }

  it("builds a frozen command with canonical money and optional reasons, keeping an unparseable discount verbatim for server rejection", () => {
    const command = buildSaleCommand(commandInput)
    expect(command).toMatchObject({
      idempotency_key: "si-1",
      period_id: "period-1",
      party_id: null,
      memo: null,
      discount_amount: "5.00",
      warranty_policy_id: null,
      promotion_preview_token: "token-1",
      credit_override_reason: "owner approved",
    })
    expect(command).not.toHaveProperty("manual_discount_reason")
    expect(Object.isFrozen(command)).toBe(true)
    expect(Object.isFrozen(command.lines)).toBe(true)
    expect(Object.isFrozen(command.lines[0])).toBe(true)
    expect(Object.isFrozen(command.settlements[0])).toBe(true)
    expect(
      buildSaleCommand({ ...commandInput, discount: "1.234" }).discount_amount
    ).toBe("1.234")
  })

  it("sends café order facts only when given; never an order number", () => {
    const counter = buildSaleCommand(commandInput)
    expect(counter).not.toHaveProperty("service")
    expect(
      JSON.stringify(buildSaleCommand({ ...commandInput, service: null }))
    ).toBe(JSON.stringify(counter))
    const service = saleService("dine_in", " Terrace 4 ", "02")
    expect(service).toEqual({
      order_type: "dine_in",
      table_label: "Terrace 4",
      guests: 2,
    })
    const command = buildSaleCommand({ ...commandInput, service })
    expect(command.service).toEqual(service)
    expect(Object.isFrozen(command.service)).toBe(true)
    // A table and guests belong to dine in; blank or out-of-range guests drop.
    expect(saleService("takeaway", "4", "2")).toEqual({
      order_type: "takeaway",
    })
    expect(saleService("dine_in", "  ", "0")).toEqual({ order_type: "dine_in" })
    expect(saleService("", "4", "2")).toBeNull()
    expect(["", "0", "100", "2a", "1.5"].map(parseSaleGuests)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ])
    expect(["1", " 99 "].map(parseSaleGuests)).toEqual([1, 99])
  })

  it("adds held/draft links, reference and notes only when supplied and preserves unlinked serialization", () => {
    const counter = buildSaleCommand(commandInput)
    expect(counter).not.toHaveProperty("held_cart_id")
    expect(counter).not.toHaveProperty("held_cart_version")
    expect(
      JSON.stringify(buildSaleCommand({ ...commandInput, heldCartLink: null }))
    ).toBe(JSON.stringify(counter))
    const linked = buildSaleCommand({
      ...commandInput,
      heldCartLink: { id: "held", version: 3 },
    })
    const { held_cart_id, held_cart_version, ...rest } = linked
    expect({ held_cart_id, held_cart_version }).toEqual({
      held_cart_id: "held",
      held_cart_version: 3,
    })
    expect(rest).toEqual(counter)
    // Draft link, reference and notes are added only when supplied.
    expect(Object.keys(counter)).not.toEqual(
      expect.arrayContaining(["draft_id", "customer_reference"])
    )
    expect(counter).not.toHaveProperty("draft_version")
    expect(counter).not.toHaveProperty("customer_notes")
    expect(
      JSON.stringify(
        buildSaleCommand({
          ...commandInput,
          customerReference: "  ",
          customerNotes: "",
          draftLink: null,
        })
      )
    ).toBe(JSON.stringify(counter))
    expect(
      buildSaleCommand({
        ...commandInput,
        customerReference: " PO-1 ",
        customerNotes: "Gate 2\nCall first ",
        draftLink: { id: "draft-1", version: 4 },
      })
    ).toMatchObject({
      customer_reference: "PO-1",
      customer_notes: "Gate 2\nCall first",
      draft_id: "draft-1",
      draft_version: 4,
    })
  })

  it("lists frozen review facts with money values flagged", () => {
    const command = buildSaleCommand({
      ...commandInput,
      transactionDate: { transaction_date: "2026-10-01", backdate_reason: "r" },
      memo: "note",
      lines: [device, packAccessory],
    })
    const items = saleReviewItems(command, {
      reviewDate: "Today",
      periodLabel: undefined,
      customerLabel: "Aisha",
      lines: [device, packAccessory],
      draftGross: "1031.00",
      draftNet: "1026.00",
      tenderTotal: "1026.00",
    })
    expect(items.map((item) => item.label)).toEqual([
      "Date",
      "Accounting period",
      "Customer",
      "Line 1 · Phone",
      "Line 2 · CASE Case",
      "Subtotal",
      "Total",
      "Payment total",
      "Payment details",
      "Manual discount",
      "Memo",
      "Reason for earlier date",
    ])
    expect(items.map((item) => item.label)).not.toContain("Recorded time")
    expect(items.map((item) => item.label)).not.toContain("Saved sale")
    expect(items[0].value).toBe("2026-10-01")
    expect(items[1].value).toBe("Accounting period")
    expect(items[3].value).toBe("356000000000001 · 1 × QAR 1000.00")
    expect(items[4].value).toBe("2 × QAR 15.50 · 24 pc")
    expect(items[5]).toEqual({
      label: "Subtotal",
      value: "1031.00",
      money: true,
    })
    expect(items[8].value).toBe("Cash QAR 995.00 · No till selected")
  })

  it("keeps method, amount, cash till and card reference on the payment row", () => {
    const command = buildSaleCommand({
      ...commandInput,
      settlements: [
        { method: "cash", amount: "100.00", cash_session_id: "till-1" },
        {
          method: "card_terminal",
          amount: "50.00",
          terminal_reference: "TERM-9",
        },
      ],
    })
    const context = {
      reviewDate: "Today",
      periodLabel: "October",
      customerLabel: "Maya",
      lines: [device],
      draftGross: "150.00",
      draftNet: "150.00",
      tenderTotal: "150.00",
    }
    const labeled = saleReviewItems(command, {
      ...context,
      tillLabel: "Till opened 10 Oct 2026, 09:35 · QAR 200.00",
    })
    expect(
      labeled.find((item) => item.label === "Payment details")?.value
    ).toBe(
      "Cash QAR 100.00 · Till opened 10 Oct 2026, 09:35 · QAR 200.00; Card terminal QAR 50.00 · TERM-9"
    )
    const unlabeled = saleReviewItems(command, context)
    expect(
      unlabeled.find((item) => item.label === "Payment details")?.value
    ).toBe(
      "Cash QAR 100.00 · Selected till unavailable; Card terminal QAR 50.00 · TERM-9"
    )
    const unattributed = saleReviewItems(
      buildSaleCommand({
        ...commandInput,
        settlements: [
          { method: "cash", amount: "12.50", cash_session_id: null },
        ],
      }),
      context
    )
    expect(
      unattributed.find((item) => item.label === "Payment details")?.value
    ).toBe("Cash QAR 12.50 · No till selected")
    expect(JSON.stringify(unlabeled)).not.toContain("till-1")
    const sellReview = saleReviewItems(command, {
      ...context,
      includePaymentDetails: false,
    })
    expect(sellReview.map((item) => item.label)).not.toContain(
      "Payment details"
    )
  })
})

describe("POS sale command stays identical (0081 editor fields)", () => {
  const posInput = {
    transactionDate: {},
    idempotencyKey: "si-pos",
    periodId: "period-1",
    partyId: "customer-1",
    memo: "",
    discount: "0.00",
    warrantyPolicyId: "",
    promotionPreviewToken: "token-1",
    manualDiscountReason: "",
    creditOverrideReason: "",
    lines: [device, packAccessory, service],
    settlements: [{ method: "cash", amount: "1051.00", cash_session_id: null }],
  }

  it("serializes a POS command exactly as before line discounts and terms", () => {
    const command = buildSaleCommand(posInput)
    // Exact JSON (keys and order) of the pre-0081 POS command.
    expect(JSON.stringify(command)).toBe(
      JSON.stringify({
        idempotency_key: "si-pos",
        period_id: "period-1",
        party_id: "customer-1",
        memo: null,
        discount_amount: "0.00",
        warranty_policy_id: null,
        promotion_preview_token: "token-1",
        lines: [
          { kind: "device", device_id: "device-1", unit_price: "1000.00" },
          {
            kind: "accessory",
            variant_id: "variant-case",
            quantity: "2",
            unit_price: "15.50",
            pack_version_id: "pack-1",
          },
          { kind: "service", service_id: "service-1", unit_price: "20.00" },
        ],
        settlements: [
          { method: "cash", amount: "1051.00", cash_session_id: null },
        ],
      })
    )
    expect(
      JSON.stringify(buildSaleCommand({ ...posInput, paymentTerms: null }))
    ).toBe(JSON.stringify(command))
  })

  it("keeps the POS preview key, preview lines and review facts unchanged", () => {
    expect(cartPreviewKey([device, accessory, service])).toBe(
      "device:variant-phone:1000.00|accessory:variant-case:31.00|service:service-1:20.00"
    )
    for (const line of promotionPreviewLines([device, accessory, service])) {
      expect(Object.keys(line)).toEqual(["item_kind", "item_id", "gross"])
    }
    expect(saleLineDiscountTotal([device, accessory, service])).toBe("0.00")
    expect(hasLineDiscounts([device, accessory, service])).toBe(false)
  })
})

describe("editor line discounts and terms", () => {
  const discountedService: CartLine = { ...service, discount_percent: "10.00" }
  const discountedAccessory: CartLine = {
    ...accessory,
    discount_amount: "1.00",
  }

  it("converts percents like the server", () => {
    expect(lineDiscountAmount(discountedService)).toBe("2.00")
    expect(lineDiscountAmount(discountedAccessory)).toBe("1.00")
    expect(lineDiscountAmount(device)).toBe("0.00")
    expect(
      saleLineDiscountTotal([device, discountedAccessory, discountedService])
    ).toBe("3.00")
  })

  it("replaces promotions with line discounts and combines the manual discount", () => {
    const base = {
      gross: "100.00",
      promotionNet: "90.00",
      promotionPending: false,
      promotionError: false,
    }
    expect(saleDraftNet({ ...base, discount: "", lineDiscount: "10.00" })).toBe(
      "90.00"
    )
    expect(
      saleDraftNet({ ...base, discount: "5", lineDiscount: "10.00" })
    ).toBe("85.00")
    expect(saleDraftNet({ ...base, discount: "", lineDiscount: null })).toBe(
      null
    )
  })

  it("sends discounts on lines, previews and keys only where present", () => {
    expect(toSaleLineInputs([discountedService, discountedAccessory])).toEqual([
      {
        kind: "service",
        service_id: "service-1",
        unit_price: "20.00",
        discount_percent: "10.00",
      },
      {
        kind: "accessory",
        variant_id: "variant-case",
        quantity: "2",
        unit_price: "15.50",
        discount_amount: "1.00",
      },
    ])
    expect(promotionPreviewLines([discountedService])).toEqual([
      {
        item_kind: "service",
        item_id: "service-1",
        gross: "20.00",
        discount_percent: "10.00",
      },
    ])
    expect(cartPreviewKey([discountedService, discountedAccessory])).toBe(
      "service:service-1:20.00:p10.00|accessory:variant-case:31.00:d1.00"
    )
  })

  it("adds exactly one payment-terms field and lists line discounts in review", () => {
    const input = {
      transactionDate: {},
      idempotencyKey: "si-2",
      periodId: "period-1",
      partyId: "customer-1",
      memo: "",
      discount: "0.00",
      warrantyPolicyId: "",
      promotionPreviewToken: "token-1",
      manualDiscountReason: "",
      creditOverrideReason: "",
      lines: [discountedService],
      settlements: [],
    }
    const days = buildSaleCommand({
      ...input,
      paymentTerms: { payment_terms_days: 45 },
    })
    expect(days).toMatchObject({ payment_terms_days: 45 })
    expect(days).not.toHaveProperty("due_on")
    const date = buildSaleCommand({
      ...input,
      paymentTerms: { due_on: "2026-11-14" },
    })
    expect(date).toMatchObject({ due_on: "2026-11-14" })
    expect(date).not.toHaveProperty("payment_terms_days")
    expect(
      buildSaleCommand({ ...input, paymentTerms: { payment_terms_days: 0 } })
    ).toMatchObject({ payment_terms_days: 0 })
    const items = saleReviewItems(days, {
      reviewDate: "Today",
      periodLabel: "October",
      customerLabel: "Maya",
      lines: [discountedService],
      draftGross: "20.00",
      draftNet: "18.00",
      tenderTotal: "18.00",
    })
    expect(items[3].value).toBe("1 × QAR 20.00 · line discount QAR 2.00 (10%)")
  })
})

describe("saleCanPost", () => {
  const ready = {
    transactionDateCanPost: true,
    periodId: "period-1",
    lines: [service],
    draftNet: "20.00",
    cartSettled: true,
    promotionToken: "token",
    promotionPending: false,
    promotionError: false,
    promotionReviewRequired: false,
    settlement: { ...EMPTY_SETTLEMENT, cash: "20" },
    tenderTotal: "20.00",
    partyId: "",
    pendingPartyId: null,
  }

  it("accepts a complete matched sale, requires tender to match net, a customer for on-account settlement and no tender for a zero net sale", () => {
    expect(saleCanPost(ready)).toBe(true)
    expect(saleCanPost({ ...ready, tenderTotal: "19.00" })).toBe(false)
    const onAccount = {
      ...ready,
      settlement: { ...EMPTY_SETTLEMENT, on_account: "20" },
    }
    expect(saleCanPost(onAccount)).toBe(false)
    expect(saleCanPost({ ...onAccount, partyId: "party-1" })).toBe(true)
    expect(
      saleCanPost({
        ...ready,
        draftNet: "0.00",
        tenderTotal: "0.00",
        settlement: EMPTY_SETTLEMENT,
      })
    ).toBe(true)
    expect(
      saleCanPost({ ...ready, draftNet: "0.00", tenderTotal: "20.00" })
    ).toBe(false)
  })

  it("blocks unsettled, unconfirmed, pending or repeated state", () => {
    expect(saleCanPost({ ...ready, cartSettled: false })).toBe(false)
    expect(saleCanPost({ ...ready, promotionToken: undefined })).toBe(false)
    expect(saleCanPost({ ...ready, promotionReviewRequired: true })).toBe(false)
    expect(saleCanPost({ ...ready, pendingPartyId: "" })).toBe(false)
    expect(
      saleCanPost({
        ...ready,
        lines: [{ ...service, price_needs_confirmation: true }],
      })
    ).toBe(false)
    expect(saleCanPost({ ...ready, lines: [] })).toBe(false)
    expect(saleCanPost({ ...ready, periodId: "" })).toBe(false)
    // A line still repeated blocks the sale even without its message.
    expect(
      saleCanPost({
        ...ready,
        lines: [{ ...service, attention: null, repeated_attention: true }],
      })
    ).toBe(false)
  })
})

describe("isStalePromotionPreview", () => {
  it("recognizes only the exact stale-preview conflict", () => {
    expect(
      isStalePromotionPreview(
        new ApiRequestError(
          "The discounts changed. Review them and try again.",
          409,
          "conflict"
        )
      )
    ).toBe(true)
    expect(
      isStalePromotionPreview(new ApiRequestError("other", 409, "conflict"))
    ).toBe(false)
    expect(isStalePromotionPreview(new Error("x"))).toBe(false)
  })
})

describe("repeated items in a restored cart", () => {
  it("flags every repeat after the first, leaves unique lines alone and clears the flag once the other line is removed, keeping unrelated attention", () => {
    const repeat: CartLine = { ...accessory, key: "a-repeat" }
    const repeatedService: CartLine = { ...service, key: "s-repeat" }
    const flagged = flagRepeatedLines([
      device,
      accessory,
      service,
      repeat,
      repeatedService,
    ])
    expect(flagged[0]).toBe(device)
    expect(flagged[1]).toBe(accessory)
    expect(flagged[2]).toBe(service)
    expect(flagged[3]).toMatchObject({
      key: "a-repeat",
      attention: REPEATED_LINE_ATTENTION,
      repeated_attention: true,
    })
    expect(flagged[4]).toMatchObject({
      key: "s-repeat",
      repeated_attention: true,
    })

    const pair = flagRepeatedLines([
      accessory,
      { ...accessory, key: "a-repeat" },
    ])
    const afterRemoval = clearResolvedRepeats([pair[1]])
    expect(afterRemoval[0]).toMatchObject({
      key: "a-repeat",
      attention: null,
      repeated_attention: false,
    })
    // Still repeated: the flag stays.
    expect(clearResolvedRepeats(pair)[1]).toMatchObject({
      repeated_attention: true,
    })
    // An unrelated attention message survives clearing.
    const line: CartLine = {
      ...accessory,
      attention: "This item's variant is inactive. Remove the line.",
      repeated_attention: true,
    }
    expect(clearResolvedRepeats([line])[0]).toMatchObject({
      attention: "This item's variant is inactive. Remove the line.",
      repeated_attention: false,
    })
  })
})

describe("item options on cart lines (D3)", () => {
  const oat = { id: "c-oat", group: "Milk", name: "Oat milk", price: "3.00" }
  const shot = {
    id: "c-shot",
    group: "Extras",
    name: "Extra shot",
    price: "4.00",
  }
  const oatLatte: CartLine = {
    ...accessory,
    key: "a-oat",
    quantity: "1",
    options: [oat, shot],
    unit_price: "23.00",
    price_source: savedPrice("23.00"),
  }
  const plainLatte: CartLine = { ...accessory, key: "a-plain", quantity: "1" }

  it("sends choice ids only for a line with options", () => {
    expect(toSaleLineInputs([oatLatte, plainLatte])).toEqual([
      {
        kind: "accessory",
        variant_id: "variant-case",
        quantity: "1",
        unit_price: "23.00",
        options: ["c-oat", "c-shot"],
      },
      {
        kind: "accessory",
        variant_id: "variant-case",
        quantity: "1",
        unit_price: "15.50",
      },
    ])
  })

  it("keeps a plain line's preview key and separates option sets", () => {
    expect(cartPreviewKey([plainLatte])).toBe("accessory:variant-case:15.50")
    expect(cartPreviewKey([oatLatte])).toBe(
      "accessory:variant-case|c-oat,c-shot:23.00"
    )
  })

  it("treats one item with different option sets as different lines", () => {
    const oatOnly: CartLine = { ...oatLatte, key: "a-oat-only", options: [oat] }
    const flagged = flagRepeatedLines([plainLatte, oatLatte, oatOnly])
    expect(flagged.every((line) => !line.repeated_attention)).toBe(true)
    const sameSet = flagRepeatedLines([
      oatLatte,
      { ...oatLatte, key: "a-again", options: [shot, oat] },
    ])
    expect(sameSet[1]).toMatchObject({ repeated_attention: true })
  })

  it("names the options on the review line", () => {
    const command = buildSaleCommand({
      transactionDate: {},
      idempotencyKey: "si-options",
      periodId: "period-1",
      partyId: "",
      memo: "",
      discount: "",
      warrantyPolicyId: "",
      promotionPreviewToken: "",
      manualDiscountReason: "",
      creditOverrideReason: "",
      lines: [oatLatte],
      settlements: [{ method: "cash", amount: "23.00", cash_session_id: null }],
    })
    const items = saleReviewItems(command, {
      reviewDate: "2026-12-02",
      periodLabel: "December",
      customerLabel: undefined,
      lines: [oatLatte],
      draftGross: "23.00",
      draftNet: "23.00",
      tenderTotal: "23.00",
    })
    expect(
      items.some((item) =>
        String(item.label).includes("(Oat milk, Extra shot)")
      )
    ).toBe(true)
  })
})

describe("tips and service charge (D4)", () => {
  it("adds the service charge and tip to the items", () => {
    const amounts = saleChargeAmounts({
      itemsNet: "33.33",
      serviceChargePercent: "12.50",
      tipText: " 5 ",
    })
    expect(amounts).toEqual({
      serviceCharge: "4.17",
      tip: "5.00",
      amountDue: "42.50",
    })
    expect(saleChargesInput(amounts)).toEqual({
      service_charge: true,
      tip_amount: "5.00",
    })
  })

  it("leaves out zero charges and sends nothing without them", () => {
    const amounts = saleChargeAmounts({
      itemsNet: "20.00",
      serviceChargePercent: null,
      tipText: "",
    })
    expect(amounts).toEqual({
      serviceCharge: null,
      tip: null,
      amountDue: "20.00",
    })
    expect(saleChargesInput(amounts)).toBeNull()
    expect(
      saleChargesInput(
        saleChargeAmounts({
          itemsNet: "0.04",
          serviceChargePercent: "10",
          tipText: "0",
        })
      )
    ).toBeNull()
  })

  it("refuses a tip that is not money or below zero", () => {
    for (const tipText of ["abc", "-1", "1.234"]) {
      expect(
        saleChargeAmounts({
          itemsNet: "20.00",
          serviceChargePercent: null,
          tipText,
        })
      ).toBeNull()
    }
    expect(saleChargesInput(null)).toBeNull()
  })

  it("puts the charges on the command and the review before the total", () => {
    const command = buildSaleCommand({
      transactionDate: {},
      idempotencyKey: "si-charges",
      periodId: "period-1",
      partyId: "",
      memo: "",
      discount: "",
      warrantyPolicyId: "",
      promotionPreviewToken: "",
      manualDiscountReason: "",
      creditOverrideReason: "",
      lines: [service],
      settlements: [{ method: "cash", amount: "27.00", cash_session_id: null }],
      service: { order_type: "dine_in" },
      charges: { service_charge: true, tip_amount: "5.00" },
    })
    expect(command.charges).toEqual({
      service_charge: true,
      tip_amount: "5.00",
    })
    expect(Object.isFrozen(command.charges)).toBe(true)
    const labels = saleReviewItems(command, {
      reviewDate: "2026-12-03",
      periodLabel: "December",
      customerLabel: undefined,
      lines: [service],
      draftGross: "20.00",
      draftNet: "27.00",
      tenderTotal: "27.00",
      serviceCharge: "2.00",
      serviceChargePercent: "10.00",
      tip: "5.00",
    }).map((item) => String(item.label))
    const total = labels.indexOf("Total")
    expect(labels.indexOf("Service charge 10%")).toBeGreaterThan(-1)
    expect(labels.indexOf("Service charge 10%")).toBeLessThan(total)
    expect(labels.indexOf("Tip")).toBeLessThan(total)
    expect(labels.indexOf("Tip")).toBeGreaterThan(-1)

    const plain = buildSaleCommand({
      transactionDate: {},
      idempotencyKey: "si-plain",
      periodId: "period-1",
      partyId: "",
      memo: "",
      discount: "",
      warrantyPolicyId: "",
      promotionPreviewToken: "",
      manualDiscountReason: "",
      creditOverrideReason: "",
      lines: [service],
      settlements: [{ method: "cash", amount: "20.00", cash_session_id: null }],
    })
    expect(plain).not.toHaveProperty("charges")
  })
})
