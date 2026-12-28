import { afterEach, describe, expect, it } from "vite-plus/test"

import {
  unrecordedLineIdentity,
  type DocumentLineView,
  type DocumentView,
} from "./types"

import {
  saleReturnNetPreview,
  selectedPurchaseReturnTotal,
  selectedSaleReturnGross,
} from "./return-preview"
import { setShopLocation } from "./shop-location"

const line = (
  line_kind: string,
  line_amount: string,
  extra: Partial<DocumentLineView> = {}
): DocumentLineView => ({
  line_no: 1,
  line_kind,
  line_amount,
  variant_id: null,
  device_id: null,
  service_id: null,
  quantity: "1",
  unit_price: line_amount,
  unit_cost: null,
  memo: "",
  identity: unrecordedLineIdentity,
  ...extra,
})
const original: DocumentView = {
  id: "sale",
  doc_type: "sale",
  status: "posted",
  doc_number: "SI-1",
  period_id: null,
  party_id: null,
  originating_document_id: null,
  linked_document_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: null,
  journal_id: null,
  tax_status: "not_configured",
  tax_applied: false,
  original_on_account: "0.00",
  journal_lines: [],
  settlements: [],
  lines: [
    line("service", "3.00", { service_id: "svc" }),
    line("account", "1.00"),
  ],
}

describe("return preview", () => {
  it("fails closed for every invalid quantity", () => {
    for (const quantity of ["abc", "1.00001", "-1", "0", " ", "1e2"]) {
      const document = {
        ...original,
        lines: [
          line("accessory", "10.00", { variant_id: "v", unit_cost: "8.00" }),
        ],
      }
      expect(
        selectedSaleReturnGross(document, [], { v: quantity }, [], {}),
        `sale ${quantity}`
      ).toBeNull()
      expect(
        selectedPurchaseReturnTotal(document, [], { v: quantity }),
        `purchase ${quantity}`
      ).toBeNull()
      const service = {
        ...original,
        lines: [line("service", "10.00", { service_id: "s" })],
      }
      expect(
        selectedSaleReturnGross(service, [], {}, ["s"], { s: quantity }),
        `service ${quantity}`
      ).toBeNull()
    }
  })

  it("does not invent missing purchase costs", () => {
    const accessory = {
      ...original,
      lines: [line("accessory", "10.00", { variant_id: "v" })],
    }
    expect(selectedPurchaseReturnTotal(accessory, [], { v: "1" })).toBeNull()
    const device = {
      ...original,
      lines: [line("device", "10.00", { device_id: "d" })],
    }
    expect(selectedPurchaseReturnTotal(device, ["d"], {})).toBeNull()
  })
  it("uses cumulative half-away discounted entitlement and excludes account lines", () => {
    expect(saleReturnNetPreview(original, [], "1.00")).toBe("0.67")
    const first = {
      ...original,
      id: "r1",
      doc_type: "sale_return",
      originating_document_id: "sale",
      lines: [line("service", "1.00")],
    }
    expect(saleReturnNetPreview(original, [first], "1.00")).toBe("0.66")
    const second = { ...first, id: "r2", lines: [line("service", "1.00")] }
    expect(saleReturnNetPreview(original, [first, second], "1.00")).toBe("0.67")
  })

  it("rounds fractional selected quantities and purchase acquisition costs", () => {
    const fractional = {
      ...original,
      lines: [
        line("accessory", "0.00", {
          variant_id: "v",
          quantity: "2.0000",
          unit_price: "10.00",
        }),
      ],
    }
    expect(
      selectedSaleReturnGross(fractional, [], { v: "0.2500" }, [], {})
    ).toBe("2.50")
    const purchase = {
      ...fractional,
      lines: [
        line("accessory", "0.00", {
          variant_id: "v",
          quantity: "2.0000",
          unit_price: "10.00",
          unit_cost: "8.00",
        }),
      ],
    }
    expect(selectedPurchaseReturnTotal(purchase, [], { v: "0.2500" })).toBe(
      "2.00"
    )
  })

  it("allocates packed sale gross and purchase value from remaining quantity and amount", () => {
    const packedSale = {
      ...original,
      id: "packed-sale",
      lines: [
        line("accessory", "200.01", {
          variant_id: "v",
          quantity: "36.0000",
          unit_price: "5.56",
          identity: {
            ...unrecordedLineIdentity,
            pack_version_id: "pack-box",
          },
        }),
      ],
    }
    const firstReturn = {
      ...original,
      id: "packed-return-1",
      doc_type: "sale_return",
      originating_document_id: "packed-sale",
      lines: [
        line("accessory", "66.67", {
          variant_id: "v",
          quantity: "12.0000",
        }),
      ],
    }
    expect(
      selectedSaleReturnGross(packedSale, [], { v: "12" }, [], {}, [
        firstReturn,
      ])
    ).toBe("66.67")
    expect(
      selectedSaleReturnGross(packedSale, [], { v: "24" }, [], {}, [
        firstReturn,
      ])
    ).toBe("133.34")

    const packedPurchase = {
      ...original,
      id: "purchase",
      doc_type: "supplier_purchase",
      lines: [
        line("accessory", "200.00", {
          variant_id: "v",
          quantity: "24.0000",
          unit_price: "8.33",
          unit_cost: "8.33",
          identity: {
            ...unrecordedLineIdentity,
            pack_version_id: "pack-box",
          },
        }),
      ],
    }
    expect(selectedPurchaseReturnTotal(packedPurchase, [], { v: "12" })).toBe(
      "100.00"
    )

    const priorReturn = {
      ...original,
      id: "return-1",
      doc_type: "purchase_return",
      originating_document_id: "purchase",
      lines: [
        line("accessory", "50.00", {
          variant_id: "v",
          quantity: "6.0000",
          unit_price: "8.33",
          unit_cost: "8.33",
        }),
      ],
    }
    expect(
      selectedPurchaseReturnTotal(packedPurchase, [], { v: "6" }, [priorReturn])
    ).toBe("50.00")
    expect(
      selectedPurchaseReturnTotal(packedPurchase, [], { v: "18" }, [
        priorReturn,
      ])
    ).toBe("150.00")
  })
})

describe("return preview at the shop currency's minor units", () => {
  afterEach(() => setShopLocation(null))

  const packed = (amount: string, unit: string): DocumentView => ({
    ...original,
    id: "packed",
    lines: [
      line("accessory", amount, {
        variant_id: "v",
        quantity: "3.0000",
        unit_price: unit,
        unit_cost: unit,
        identity: { ...unrecordedLineIdentity, pack_version_id: "pack-box" },
      }),
    ],
  })
  const prior = (doc_type: string, amount: string): DocumentView => ({
    ...original,
    id: "prior",
    doc_type,
    originating_document_id: "packed",
    lines: [line("accessory", amount, { variant_id: "v", quantity: "1.0000" })],
  })

  it("keeps three decimals in a Kuwaiti shop", () => {
    setShopLocation({
      country_code: "KW",
      time_zone: "Asia/Kuwait",
      base_currency: "KWD",
      money_scale: 3,
    })
    const document = packed("10.000", "3.333")
    expect(selectedPurchaseReturnTotal(document, [], { v: "1" })).toBe("3.333")
    expect(
      selectedPurchaseReturnTotal(document, [], { v: "2" }, [
        prior("purchase_return", "3.333"),
      ])
    ).toBe("6.667")
    expect(
      selectedSaleReturnGross(document, [], { v: "2" }, [], {}, [
        prior("sale_return", "3.333"),
      ])
    ).toBe("6.667")
    const discounted = {
      ...original,
      lines: [
        line("service", "3.000", { service_id: "svc" }),
        line("account", "1.000"),
      ],
    }
    expect(saleReturnNetPreview(discounted, [], "1.000")).toBe("0.667")
  })

  it("keeps whole amounts in a Japanese shop", () => {
    setShopLocation({
      country_code: "JP",
      time_zone: "Asia/Tokyo",
      base_currency: "JPY",
      money_scale: 0,
    })
    const document = packed("1000", "333")
    expect(selectedPurchaseReturnTotal(document, [], { v: "1" })).toBe("333")
    expect(
      selectedSaleReturnGross(document, [], { v: "2" }, [], {}, [
        prior("sale_return", "333"),
      ])
    ).toBe("667")
    const discounted = {
      ...original,
      lines: [
        line("service", "300", { service_id: "svc" }),
        line("account", "100"),
      ],
    }
    expect(saleReturnNetPreview(discounted, [], "100")).toBe("67")
  })
})
