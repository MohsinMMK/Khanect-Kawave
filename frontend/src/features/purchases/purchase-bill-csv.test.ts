import { describe, expect, it } from "vite-plus/test"

import type { DocumentListRow, DocumentView, Party } from "@/lib/types"
import { buildCsv } from "@/lib/export-table"
import { purchaseExportColumns } from "./purchase-bill-csv"

describe("purchaseExportColumns", () => {
  it("exports filtered posted facts while neutralizing formulas, tabs and carriage returns and preserving long identifiers", () => {
    const documents = [
      {
        id: "ret-1",
        doc_type: "purchase_return",
        status: "posted",
        doc_number: "PR-000001",
        period_id: "period-1",
        party_id: "party-1",
        originating_document_id: "purchase-1",
        linked_document_id: null,
        currency: "QAR",
        memo: "",
        offset_amount: null,
        posted_at: "2026-09-12T08:42:00Z",
        journal_id: "journal-1",
        tax_status: "not_configured",
        tax_applied: false,
        lines: [
          {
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
            identity: {
              recorded_at_posting: true,
              product_name: "Phone",
              variant_name: "128GB",
              sku: "SKU-1",
              imeis: ["111111111111111", "222222222222222"],
              serial: "=unsafe",
              serial_manufacturer_scope: null,
              service_name: null,
            },
          },
        ],
        journal_lines: [],
        settlements: [],
        original_on_account: "0.00",
      },
    ] satisfies DocumentView[]
    const parties = [
      {
        id: "party-1",
        display_name: "=SUM(1,2)",
        is_customer: false,
        is_supplier: true,
        notes: "",
        customer_group_id: null,
        customer_group_name: null,
        customer_payment_terms_days: null,
        supplier_payment_terms_days: null,
        effective_customer_payment_terms_days: 0,
        effective_supplier_payment_terms_days: 0,
        is_active: true,
      },
    ] satisfies Party[]

    const csv = buildCsv(
      purchaseExportColumns(parties, () => "12 Sept 2026, 11:42"),
      documents as unknown as DocumentListRow[]
    )

    expect(csv).toContain('"\'=SUM(1,2)"')
    expect(csv).toContain("111111111111111 | 222222222222222 | =unsafe")
    // A single IMEI keeps its digits when a spreadsheet opens the CSV.
    const single = buildCsv(
      purchaseExportColumns(parties, () => ""),
      [
        {
          ...documents[0],
          lines: [
            {
              ...documents[0].lines[0],
              identity: {
                ...documents[0].lines[0].identity,
                imeis: ["333333333333333"],
                serial: null,
              },
            },
          ],
        },
      ] as unknown as DocumentListRow[]
    )
    expect(single).toContain('"\'333333333333333"')
    // Totals are numbers, so a negative total is not mistaken for a formula.
    expect(csv).toContain('"-900"')

    // Values that start with a tab or carriage return are neutralized too.
    const controlDocuments = [
      {
        id: "p-1",
        doc_type: "purchase",
        doc_number: "\t=cmd",
        party_name: "\rlead",
        posted_at: "2026-09-12T08:42:00Z",
        item_count: 1,
        total: "10.00",
      },
    ] as unknown as DocumentListRow[]
    const controlCsv = buildCsv(
      purchaseExportColumns([], () => "12 Sept 2026"),
      controlDocuments
    )

    expect(controlCsv).toContain('"\'\t=cmd"')
    expect(controlCsv).toContain('"\'\rlead"')
  })
})
