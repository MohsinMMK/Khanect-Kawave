import { describe, expect, it, vi } from "vite-plus/test"

import {
  boundRows,
  buildCsv,
  collectRegisterRows,
  collectPages,
  csvRowCount,
  exportFilename,
  numberCell,
  printedCell,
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
  it("turns plain decimals into numbers, keeps the rest as text and names files from a stem, the shop date and an extension", () => {
    expect(numberCell("12.50")).toBe(12.5)
    expect(numberCell("-4")).toBe(-4)
    expect(numberCell("007")).toBe("007")
    expect(numberCell("12 QAR")).toBe("12 QAR")
    expect(numberCell("1234567890123456789")).toBe("1234567890123456789")
    expect(numberCell(null)).toBe("")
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

describe("printedCell", () => {
  it("prints a column's own text when it has one, else its value", () => {
    const row = { total: "12.50" }
    expect(
      printedCell(
        {
          header: "Total",
          value: (r: typeof row) => numberCell(r.total),
          text: (r: typeof row) => `QAR ${r.total}`,
        },
        row
      )
    ).toBe("QAR 12.50")
    expect(
      printedCell(
        { header: "Total", value: (r: typeof row) => numberCell(r.total) },
        row
      )
    ).toBe("12.5")
  })
})

describe("collecting pages", () => {
  it("stops at the bound and reports that more exist, but not when the server reports no more rows", async () => {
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
    await expect(
      collectRegisterRows(
        async () => ({ rows: [1, 2, 3], has_more: false }),
        5000
      )
    ).resolves.toEqual({ rows: [1, 2, 3], truncated: false })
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
