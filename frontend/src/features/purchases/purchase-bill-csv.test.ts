import { describe, expect, it } from "vite-plus/test"

import type { DocumentListRow } from "@/lib/types"
import { buildCsv } from "@/lib/export-table"
import { purchaseExportColumns } from "./purchase-bill-csv"

describe("purchaseExportColumns", () => {
  it("exports the row's party and the identifiers recorded at posting", () => {
    const identity = {
      recorded_at_posting: true,
      product_name: "Phone",
      variant_name: "128GB",
      sku: "SKU-1",
      imeis: ["111111111111111", "222222222222222"],
      serial: "SN-1",
      serial_manufacturer_scope: null,
      service_name: null,
    }
    const line = {
      line_no: 1,
      line_kind: "device",
      variant_id: "variant-1",
      device_id: "device-1",
      service_id: null,
      quantity: "-1.0000",
      unit_price: "-900.00",
      unit_cost: "-900.00",
      line_amount: "-900.00",
      memo: "",
      identity,
    }
    const document = {
      id: "ret-1",
      doc_type: "purchase_return",
      status: "posted",
      doc_number: "PR-000001",
      party_id: "party-1",
      party_name: "Gulf Phones",
      posted_at: "2026-09-12T08:42:00Z",
      lines: [line],
    }
    const unposted = {
      ...document,
      id: "ret-2",
      lines: [
        { ...line, identity: { ...identity, recorded_at_posting: false } },
      ],
    }

    const csv = buildCsv(
      purchaseExportColumns(() => "12 Sept 2026, 11:42"),
      [document, unposted] as unknown as DocumentListRow[]
    )
    const [, posted, notPosted] = csv.trim().split(/\r?\n/)

    expect(posted).toContain("Gulf Phones")
    expect(posted).toContain("Return to supplier")
    expect(posted).toContain("111111111111111 | 222222222222222 | SN-1")
    // Totals are numbers, so a negative total is not mistaken for a formula.
    expect(posted).toContain('"-900"')
    // Identifiers not recorded at posting stay out of the download.
    expect(notPosted).not.toContain("111111111111111")
  })
})
