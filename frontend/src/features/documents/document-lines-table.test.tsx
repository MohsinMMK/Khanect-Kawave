import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vite-plus/test"

import { unrecordedLineIdentity, type DocumentView } from "@/lib/types"

import { DocumentLinesTable } from "./document-lines-table"

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

const sale: DocumentView = {
  id: "doc-1",
  doc_type: "sale",
  status: "posted",
  doc_number: "SI-1",
  period_id: "period-1",
  party_id: null,
  originating_document_id: null,
  linked_document_id: null,
  sales_work_item_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: "2026-10-08T08:00:00Z",
  journal_id: null,
  tax_status: "not_applicable",
  tax_applied: false,
  lines: [
    {
      line_no: 1,
      line_kind: "accessory",
      variant_id: "variant-1",
      device_id: null,
      service_id: null,
      quantity: "2",
      unit_price: "10.00",
      unit_cost: "6.00",
      line_amount: "20.00",
      memo: "",
      identity: {
        ...unrecordedLineIdentity,
        recorded_at_posting: true,
        product_name: "USB-C cable",
        variant_name: "1 m",
        sku: "CABLE-1",
        base_unit_symbol: "pc",
      },
    },
  ],
  journal_lines: [],
  settlements: [],
  original_on_account: "0.00",
}

/** The database table (a grid of rows, not a <table>). */
function itemsTable() {
  const [table] = screen
    .getAllByRole("table", { name: "Items" })
    .filter((candidate) => candidate.tagName !== "TABLE")
  return table
}

describe("DocumentLinesTable", () => {
  it("lists each line with its unit cost", () => {
    render(<DocumentLinesTable document={sale} />)
    const table = itemsTable()
    expect(table).toHaveTextContent("USB-C cable")
    expect(table).toHaveTextContent("Unit cost")
    expect(table).toHaveTextContent("6.00")
    expect(table).toHaveTextContent("20.00")
  })

  it("leaves Unit cost out of a record staff may show the customer", () => {
    render(<DocumentLinesTable document={sale} cost={false} />)
    const table = itemsTable()
    expect(table).toHaveTextContent("Unit price")
    expect(table).not.toHaveTextContent("Unit cost")
    expect(table).not.toHaveTextContent("6.00")
  })

  it("shows the saved price source under the unit price", () => {
    const [line] = sale.lines
    render(
      <DocumentLinesTable
        document={{
          ...sale,
          lines: [
            {
              ...line,
              pricing: {
                source_type: "price_group",
                source_label: "Trade price",
                price_group_id: "group-1",
                configured_price: "12.00",
                final_unit_price: "10.00",
                overridden: true,
              },
            },
          ],
        }}
      />
    )
    expect(itemsTable()).toHaveTextContent("Trade price · override")
  })

  it("names each line's kind on a record's full copy only", () => {
    render(<DocumentLinesTable document={sale} details="all" />)
    expect(
      screen.getByRole("columnheader", { name: /Kind/ })
    ).toBeInTheDocument()
    expect(itemsTable()).toHaveTextContent("Accessory")
    cleanup()
    render(<DocumentLinesTable document={sale} />)
    expect(
      screen.queryByRole("columnheader", { name: /Kind/ })
    ).not.toBeInTheDocument()
  })

  it("says so when the document has no item lines", () => {
    render(<DocumentLinesTable document={{ ...sale, lines: [] }} />)
    expect(screen.getByText("No item lines.")).toBeInTheDocument()
  })
})
