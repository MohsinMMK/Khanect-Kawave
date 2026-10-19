import { describe, expect, it } from "vite-plus/test"

import { EMPTY_SETTLEMENT } from "@/lib/settlement"
import type { AccessoryIntake, DeviceIntake } from "@/lib/types"
import { buildPurchaseRequest } from "./purchase-request"

const DEVICES: DeviceIntake[] = [
  {
    variant_id: "variant-1",
    condition: "new",
    unit_cost: "120.00",
    identifiers: [{ identifier_type: "imei", value: "490154203237518" }],
  },
]

const ACCESSORIES: AccessoryIntake[] = [
  {
    variant_id: "variant-2",
    quantity: "2",
    unit_cost: "15.50",
  },
]

// Frozen capture of the pre-split inline construction from
// PurchaseForm.submitPurchase. A second copy of the builder logic would stay
// green if both copies drifted; this string fails on any byte change.
const SUPPLIER_BASE =
  '{"transaction_date":"2026-10-09","idempotency_key":"po-abc-123","period_id":"period-1","party_id":"party-1","source":"supplier","devices":[{"variant_id":"variant-1","condition":"new","unit_cost":"120.00","identifiers":[{"identifier_type":"imei","value":"490154203237518"}]}],"accessories":[{"variant_id":"variant-2","quantity":"2","unit_cost":"15.50"}],"settlements":[{"method":"cash","amount":"271.00","cash_session_id":null}]}'

const BUYBACK_BASE =
  '{"transaction_date":"2026-10-09","idempotency_key":"po-buyback-7","period_id":"period-9","party_id":"party-9","source":"individual","devices":[{"variant_id":"variant-1","condition":"new","unit_cost":"120.00","identifiers":[{"identifier_type":"imei","value":"490154203237518"}]}],"accessories":[],"settlements":[{"method":"on_account","amount":"120.00"}]}'

describe("buildPurchaseRequest", () => {
  it("builds bodies byte-identical to the captured supplier and buyback bases", () => {
    const input = {
      dateInput: { transaction_date: "2026-10-09" },
      idempotencyKey: "po-abc-123",
      periodId: "period-1",
      partyId: "party-1",
      source: "supplier",
      devices: [...DEVICES],
      accessories: [...ACCESSORIES],
      settlement: {
        ...EMPTY_SETTLEMENT,
        cash: "271.00",
        cash_session_id: "",
      },
    }
    expect(JSON.stringify(buildPurchaseRequest(input))).toBe(SUPPLIER_BASE)

    // Key order stays stable for an individual buyback on account.
    const buybackInput = {
      dateInput: { transaction_date: "2026-10-09" },
      idempotencyKey: "po-buyback-7",
      periodId: "period-9",
      partyId: "party-9",
      source: "individual",
      devices: [...DEVICES],
      accessories: [] as AccessoryIntake[],
      settlement: { ...EMPTY_SETTLEMENT, on_account: "120.00" },
    }
    expect(JSON.stringify(buildPurchaseRequest(buybackInput))).toBe(
      BUYBACK_BASE
    )
  })

  it("sends a trimmed note only when one was typed", () => {
    const input = {
      dateInput: {},
      idempotencyKey: "po-note-1",
      periodId: "period-1",
      partyId: "party-1",
      source: "supplier",
      devices: [] as DeviceIntake[],
      accessories: [...ACCESSORIES],
      settlement: { ...EMPTY_SETTLEMENT, on_account: "31.00" },
    }
    expect(buildPurchaseRequest({ ...input, memo: "  " })).not.toHaveProperty(
      "memo"
    )
    expect(
      buildPurchaseRequest({ ...input, memo: " Invoice 88 from supplier " })
    ).toMatchObject({ memo: "Invoice 88 from supplier" })
  })
})
