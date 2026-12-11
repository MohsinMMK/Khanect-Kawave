import { describe, expect, it } from "vite-plus/test"

import type { DiningTable, PosHeldCartSummary } from "@/lib/types"

import { floorPlan, orderStage, splits } from "./tables-model"

const table = (label: string, area: string | null = null): DiningTable => ({
  id: label,
  label,
  area,
  seats: 4,
  sort_order: 0,
  updated_at: "",
})
const order = (id: string, table_label: string | null) =>
  ({ id, table_label, kitchen_status: null }) as PosHeldCartSummary

describe("the floor", () => {
  it("puts each order on its table, whatever its letter case", () => {
    const floor = floorPlan(
      [table("T1", "Patio"), table("T2")],
      [order("a", " t1 "), order("b", "Garden"), order("c", null)]
    )
    expect(floor.areas.map(({ area }) => area)).toEqual(["Patio", ""])
    expect(floor.areas[0]?.tables[0]?.orders.map(({ id }) => id)).toEqual(["a"])
    expect(floor.areas[1]?.tables[0]?.orders).toEqual([])
    expect(floor.elsewhere.map(({ id }) => id)).toEqual(["b", "c"])
  })

  it("calls an order the kitchen has not seen unsent", () => {
    expect(orderStage(order("a", null))).toBe("unsent")
  })
})

it("splits only whole items without a money discount", () => {
  const line = { kind: "accessory", quantity: "3" }
  expect(splits(line)).toBe(true)
  expect(splits({ ...line, quantity: "1" })).toBe(false)
  expect(splits({ ...line, quantity: "1.5" })).toBe(false)
  expect(splits({ ...line, discount_amount: "2.00" })).toBe(false)
  expect(splits({ ...line, kind: "service" })).toBe(false)
})
