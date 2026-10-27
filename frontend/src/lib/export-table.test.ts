import { createElement, useState, type ReactNode } from "react"
import { describe, expect, it, vi } from "vite-plus/test"

import type { RecordsTableColumn } from "@/components/records-table"
import {
  boundRows,
  buildCsv,
  collectRegisterRows,
  collectPages,
  csvRowCount,
  exportColumnsFromTable,
  exportFilename,
  numberCell,
  printedCell,
  reactNodeText,
  shownNumber,
  spreadsheetSafe,
} from "./export-table"

describe("spreadsheetSafe", () => {
  it("guards formula-like text and leaves normal text alone", () => {
    expect(spreadsheetSafe("=1+1")).toBe("'=1+1")
    expect(spreadsheetSafe("  +cmd")).toBe("'  +cmd")
    expect(spreadsheetSafe("-5")).toBe("'-5")
    expect(spreadsheetSafe("@x")).toBe("'@x")
    expect(spreadsheetSafe("\tx")).toBe("'\tx")
    expect(spreadsheetSafe("Maya Stores")).toBe("Maya Stores")
    expect(spreadsheetSafe("356938035643809")).toBe("356938035643809")
  })
})

describe("shownNumber", () => {
  it("reads counts and amounts as shown, without the currency code or commas", () => {
    expect(shownNumber("1,234")).toBe(1234)
    expect(shownNumber("QAR 1,200.50")).toBe(1200.5)
    expect(shownNumber("-QAR 5.00")).toBe(-5)
    expect(shownNumber("USD 12")).toBe(12)
    expect(shownNumber("12 left")).toBe("12 left")
    expect(shownNumber("1,23")).toBe("1,23")
    expect(shownNumber("007")).toBe("007")
  })
})

describe("buildCsv", () => {
  const columns = [
    { header: "Name", value: (row: { n: string; q: number }) => row.n },
    { header: "Qty", value: (row: { n: string; q: number }) => row.q },
  ]

  it("quotes cells, doubles quotes, guards text and leaves numbers plain", () => {
    const csv = buildCsv(columns, [
      { n: '=HYPERLINK("x")', q: -3 },
      { n: 'Say "hi"\nthere', q: 12.5 },
      { n: "356938035643809", q: 0 },
    ])
    expect(csv.split("\r\n")[0]).toBe('"Name","Qty"')
    expect(csv).toContain('"\'=HYPERLINK(""x"")","-3"')
    expect(csv).toContain('"Say ""hi""\nthere","12.5"')
    // An IMEI keeps its digits when a spreadsheet opens the CSV.
    expect(csv).toContain('"\'356938035643809","0"')
  })
})

describe("numberCell and filenames", () => {
  it("turns plain decimals into numbers and keeps the rest as text", () => {
    expect(numberCell("12.50")).toBe(12.5)
    expect(numberCell("-4")).toBe(-4)
    expect(numberCell("007")).toBe("007")
    expect(numberCell("12 QAR")).toBe("12 QAR")
    expect(numberCell("1234567890123456789")).toBe("1234567890123456789")
    expect(numberCell(null)).toBe("")
  })

  it("names files from a stem, the shop date and an extension", () => {
    expect(exportFilename("Stock history", "2026-10-27", "csv")).toBe(
      "stock-history-2026-10-27.csv"
    )
    expect(exportFilename("!!!", "2026-10-27", "xlsx")).toBe(
      "export-2026-10-27.xlsx"
    )
  })
})

describe("csvRowCount", () => {
  it("counts data rows, not line breaks inside quoted cells", () => {
    expect(csvRowCount("")).toBe(0)
    expect(csvRowCount("A,B\n")).toBe(0)
    expect(csvRowCount('A,B\r\n"x","y"\r\n"two\nlines","z"\n')).toBe(2)
    expect(csvRowCount('A\n"1"\n"2"')).toBe(2)
  })
})

describe("exportColumnsFromTable", () => {
  type Row = { id: string; name: string; total: string; items: string }
  const columns: RecordsTableColumn<Row>[] = [
    { id: "photo", header: "Photo", cell: () => "img" },
    {
      id: "name",
      header: "Name",
      cell: (row) => createElement("b", null, row.name),
    },
    {
      id: "total",
      header: "Total",
      cell: (row) => createElement("span", null, `QAR ${row.total}`),
      exportValue: (row) => numberCell(row.total),
    },
    {
      id: "items",
      header: "Items",
      numeric: true,
      cell: (row) => createElement("span", null, row.items),
    },
    { id: "menu", header: "Menu", kind: "actions", cell: () => null },
    { id: "blank", header: " ", cell: () => "x" },
  ]

  it("uses header text, exportValue or cell text, and skips actions and photos", () => {
    const exportColumns = exportColumnsFromTable(columns)
    expect(exportColumns.map((column) => column.header)).toEqual([
      "Name",
      "Total",
      "Items",
    ])
    const row = { id: "1", name: "Maya", total: "12.50", items: "4" }
    expect(exportColumns.map((column) => column.value(row))).toEqual([
      "Maya",
      12.5,
      4,
    ])
    expect(exportColumns[2].value({ ...row, items: "1,200 pcs" })).toBe(
      "1,200 pcs"
    )
  })

  it("prints what the table shows while files keep the raw value", () => {
    const [name, total] = exportColumnsFromTable(columns)
    const row = { id: "1", name: "Maya", total: "12.50", items: "4" }
    expect(total.value(row)).toBe(12.5)
    expect(printedCell(total, row)).toBe("QAR 12.50")
    expect(printedCell(name, row)).toBe("Maya")
  })

  it("calls small function components for their text and falls back to children when one needs hooks", () => {
    const Money = ({ value }: { value: string }) =>
      createElement("span", null, `QAR ${value}`)
    const Dot = ({ children }: { children: ReactNode }) =>
      createElement(
        "span",
        null,
        createElement("i", { "aria-hidden": true }, "*"),
        children
      )
    const NeedsState = ({ children }: { children?: ReactNode }) => {
      useState(0)
      return createElement("div", null, children)
    }
    expect(reactNodeText(createElement(Money, { value: "12.50" }))).toBe(
      "QAR 12.50"
    )
    expect(reactNodeText(createElement(Dot, null, "Paid"))).toBe("Paid")
    expect(reactNodeText(createElement(NeedsState, null, "Kept"))).toBe("Kept")
  })

  it("shows an empty dash cell as empty in a download", () => {
    const [column] = exportColumnsFromTable<{ id: string }>([
      { id: "x", header: "X", cell: () => "—" },
    ])
    expect(column.value({ id: "1" })).toBe("")
  })

  it("reads text out of nested elements and skips aria-hidden parts", () => {
    expect(
      reactNodeText([
        "A",
        createElement("span", null, [
          "B",
          createElement("i", { "aria-hidden": true }, "icon"),
        ]),
        null,
        3,
      ])
    ).toBe("A B 3")
  })
})

describe("collecting pages", () => {
  it("stops at the bound and reports that more exist", async () => {
    const fetchPage = vi.fn(async (offset: number, size: number) => ({
      rows: Array.from({ length: size }, (_, i) => offset + i),
      has_more: true,
    }))
    const result = await collectRegisterRows(fetchPage, 250)
    expect(result.rows).toHaveLength(250)
    expect(result.rows[249]).toBe(249)
    expect(result.truncated).toBe(true)
    // Pages of 100, 100, then the 50 that fit.
    expect(fetchPage.mock.calls.map((call) => call[1])).toEqual([100, 100, 50])
  })

  it("is not truncated when the server reports no more rows", async () => {
    const result = await collectRegisterRows(
      async () => ({ rows: [1, 2, 3], has_more: false }),
      5000
    )
    expect(result).toEqual({ rows: [1, 2, 3], truncated: false })
  })

  it("follows cursors until the source ends", async () => {
    const pages: Record<string, { rows: number[]; next: string | null }> = {
      start: { rows: [1, 2], next: "b" },
      b: { rows: [3], next: null },
    }
    const result = await collectPages<number, string>({
      fetchPage: async (cursor) => pages[cursor ?? "start"],
    })
    expect(result).toEqual({ rows: [1, 2, 3], truncated: false })
  })

  it("bounds a loaded list", () => {
    expect(boundRows([1, 2, 3], 2)).toEqual({ rows: [1, 2], truncated: true })
    expect(boundRows([1], 2)).toEqual({ rows: [1], truncated: false })
  })
})
