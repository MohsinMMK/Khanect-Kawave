import { describe, expect, it } from "vite-plus/test"

import type { DocumentView } from "@/lib/types"
import { unrecordedLineIdentity } from "@/lib/types"

import { invoicePaperRows } from "./invoice-lines"

describe("invoice paper rows", () => {
  it("prints the options frozen beside a render line's identity", () => {
    const document = {
      lines: [],
      render_document: {
        lines: [
          {
            line_no: 1,
            line_kind: "accessory",
            quantity: "1.0000",
            unit_price: "23.00",
            gross_amount: "23.00",
            net_amount: "23.00",
            identity: {
              ...unrecordedLineIdentity,
              recorded_at_posting: true,
              product_name: "Cappuccino",
              variant_name: "Small",
            },
            options: [
              { group: "Milk", name: "Oat milk", price: "3.00" },
              { group: "Extras", name: "Extra shot", price: "4.00" },
            ],
          },
          {
            line_no: 2,
            line_kind: "accessory",
            quantity: "1.0000",
            unit_price: "16.00",
            gross_amount: "16.00",
            net_amount: "16.00",
            identity: {
              ...unrecordedLineIdentity,
              recorded_at_posting: true,
              product_name: "Cappuccino",
              variant_name: "Small",
            },
          },
        ],
      },
    } as unknown as DocumentView
    const [withOptions, plain] = invoicePaperRows(document)
    expect(withOptions.title).toBe("Cappuccino Small")
    expect(withOptions.identity).toEqual([
      "Milk: Oat milk +3.00",
      "Extras: Extra shot +4.00",
    ])
    expect(plain.identity).toEqual([])
  })
})
