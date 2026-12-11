import { describe, expect, it } from "vite-plus/test"

import type { KitchenTicket } from "@/lib/types"

import { totalsToMake } from "./kitchen-totals"

function ticket(
  status: KitchenTicket["status"],
  ...lines: [label: string, quantity: string, ticked?: boolean][]
) {
  return {
    status,
    lines: lines.map(([label, quantity, ticked = false]) => ({
      label,
      quantity,
      ticked,
      options: "",
      local_label: null,
    })),
  } as KitchenTicket
}

describe("totalsToMake", () => {
  it("adds up what is left across tickets", () => {
    const totals = totalsToMake([
      ticket("new", ["Latte", "2"], ["Cake", "1"], ["Tea", "1", true]),
      ticket("new", ["Latte", "1.5"], ["Cake", "-1"], ["Latte", "0"]),
      ticket("ready", ["Latte", "9"]),
    ])
    expect(totals.map(({ label, quantity }) => [label, quantity])).toEqual([
      ["Latte", 3.5],
    ])
  })
})
