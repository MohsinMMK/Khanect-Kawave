import { describe, expect, it } from "vite-plus/test"

import {
  buildAdjustmentPayload,
  type AdjustmentRequestInput,
} from "./adjustment-request"

const INPUT: AdjustmentRequestInput = {
  periodId: "period-1",
  locationId: "loc-main",
  reason: "damage",
  note: "two broken units",
  lines: [
    {
      variant_id: "variant-q",
      device_id: "",
      quantity_change: "-2",
      unit_cost: "",
      supplier_lot_code: "",
      expiry_date: "",
      supplier_id: "",
      shortage_lots: [],
    },
  ],
  variants: [{ id: "variant-q", tracking_mode: "quantity" }],
}

describe("buildAdjustmentPayload", () => {
  it("builds the documented posting body", () => {
    expect(buildAdjustmentPayload(INPUT)).toEqual({
      period_id: "period-1",
      location_id: "loc-main",
      reason_code: "damage",
      note: "two broken units",
      lines: [
        {
          variant_id: "variant-q",
          device_id: undefined,
          quantity_change: "-2",
          unit_cost: undefined,
          supplier_lot_code: undefined,
          expiry_date: undefined,
          supplier_id: undefined,
          shortage_lots: undefined,
        },
      ],
    })
  })

  it("serializes byte-identically across two independent constructions", () => {
    const first = JSON.stringify(buildAdjustmentPayload(INPUT))
    const second = JSON.stringify(
      buildAdjustmentPayload(JSON.parse(JSON.stringify(INPUT)))
    )
    expect(first).toBe(second)
    expect(first).toBe(
      '{"period_id":"period-1","location_id":"loc-main","reason_code":"damage","note":"two broken units","lines":[{"variant_id":"variant-q","quantity_change":"-2"}]}'
    )
  })

  it("requires a note for Other and at least one line", () => {
    expect(() =>
      buildAdjustmentPayload({ ...INPUT, reason: "other", note: "  " })
    ).toThrow("Add a note for Other.")
    expect(() =>
      buildAdjustmentPayload({
        ...INPUT,
        lines: [
          {
            variant_id: "",
            device_id: "",
            quantity_change: "",
            unit_cost: "",
            supplier_lot_code: "",
            expiry_date: "",
            supplier_id: "",
            shortage_lots: [],
          },
        ],
      })
    ).toThrow("Enter at least one variant and quantity change.")
  })
})
