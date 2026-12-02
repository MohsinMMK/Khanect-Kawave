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
  it("builds the documented posting body byte-identically across two independent constructions", () => {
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
    ).toThrow("Enter at least one item and quantity change.")
  })

  it("lets waste, staff meals and comps only take stock out", () => {
    for (const reason of ["waste", "staff_meal", "comp"]) {
      expect(buildAdjustmentPayload({ ...INPUT, reason }).reason_code).toBe(
        reason
      )
      expect(() =>
        buildAdjustmentPayload({
          ...INPUT,
          reason,
          lines: [{ ...INPUT.lines[0], quantity_change: "2" }],
        })
      ).toThrow(
        "Row 1: waste, staff meals and comps only take stock out. Enter a negative quantity."
      )
    }
  })

  it("matches batch quantities to the shortage exactly, never as floats", () => {
    const shortLine = (quantities: string[]) => ({
      ...INPUT,
      lines: [
        {
          ...INPUT.lines[0],
          quantity_change: "-0.3",
          shortage_lots: quantities.map((quantity, index) => ({
            lot_id: `lot-${index + 1}`,
            quantity,
          })),
        },
      ],
    })
    expect(
      buildAdjustmentPayload(shortLine(["0.1", "0.2"])).lines[0]
    ).toMatchObject({
      quantity_change: "-0.3",
      shortage_lots: [
        { lot_id: "lot-1", quantity: "0.1" },
        { lot_id: "lot-2", quantity: "0.2" },
      ],
    })
    expect(() => buildAdjustmentPayload(shortLine(["0.1", "0.1"]))).toThrow(
      "Row 1 batch quantities (0.1 + 0.1) must sum to the shortage quantity (0.3)."
    )
  })
})
