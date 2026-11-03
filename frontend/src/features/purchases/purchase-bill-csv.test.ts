import { describe, expect, it } from "vite-plus/test"

import type { DocumentListRow } from "@/lib/types"
import { buildCsv } from "@/lib/export-table"
import { formatBusinessDate } from "@/lib/qatar"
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

  it("dates a backdated purchase by its own day and marks a cancelled one", () => {
    const document = {
      id: "pur-1",
      doc_type: "supplier_purchase",
      status: "posted",
      doc_number: "PU-000001",
      party_id: null,
      originating_document_id: null,
      party_name: null,
      posted_at: "2026-11-03T06:00:00Z",
      transaction_date: "2026-10-28",
      reversed: true,
      total: "500.00",
      item_count: 1,
    } satisfies DocumentListRow

    const csv = buildCsv(
      purchaseExportColumns(() => "saved-at-stub"),
      [document, { ...document, id: "pur-2", reversed: false }]
    )
    const [header, cancelled, live] = csv.trim().split(/\r?\n/)

    expect(header).toContain("Date")
    expect(header).toContain("Saved at")
    expect(cancelled).toContain(formatBusinessDate("2026-10-28"))
    expect(cancelled).not.toContain(formatBusinessDate("2026-11-03"))
    expect(cancelled).toContain("saved-at-stub")
    expect(cancelled).toContain("Cancelled")
    expect(live).toContain("Saved")
    expect(live).not.toContain("Cancelled")
  })
})
