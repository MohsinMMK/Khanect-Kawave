import { Buffer } from "node:buffer"
import readExcelFile from "read-excel-file/node"
import { describe, expect, it } from "vite-plus/test"

import {
  buildStoredZip,
  columnLetters,
  crc32,
  xmlText,
  buildXlsx,
  sheetName,
} from "./xlsx-writer"
import type { ExportColumn } from "./export-table"

type Row = { name: string; qty: number; note: string }

const columns: ExportColumn<Row>[] = [
  { header: "Name", value: (row) => row.name },
  { header: "Qty", value: (row) => row.qty },
  { header: "Note", value: (row) => row.note },
]

async function readBack(rows: Row[]) {
  const bytes = buildXlsx(columns, rows, "Items")
  const sheets = await readExcelFile(Buffer.from(bytes))
  return sheets
}

describe("xlsx writer", () => {
  it("round-trips headers, text, numbers and Arabic and unicode text", async () => {
    const sheets = await readBack([
      { name: "آيفون ١٥", qty: 3, note: "Café — naïve ✓" },
      { name: "Plain", qty: 12.5, note: "" },
    ])
    expect(sheets).toHaveLength(1)
    expect(sheets[0].sheet).toBe("Items")
    expect(sheets[0].data[0]).toEqual(["Name", "Qty", "Note"])
    expect(sheets[0].data[1]).toEqual(["آيفون ١٥", 3, "Café — naïve ✓"])
    expect(sheets[0].data[2][0]).toBe("Plain")
    expect(sheets[0].data[2][1]).toBe(12.5)
  })

  it("writes numbers as numbers and digit text as text", async () => {
    const sheets = await readBack([
      { name: "356938035643809", qty: 7, note: "007" },
    ])
    const [, row] = sheets[0].data
    expect(typeof row[1]).toBe("number")
    expect(row[0]).toBe("356938035643809")
    expect(row[2]).toBe("007")
  })

  it("keeps formula-like text as plain text, never a formula", async () => {
    const bytes = buildXlsx(columns, [
      { name: "=SUM(A1:A9)", qty: 1, note: '+cmd|" /C calc"!A0' },
      { name: "@HYPERLINK(1)", qty: 2, note: "-2+3" },
    ])
    const text = new TextDecoder().decode(bytes)
    expect(text).not.toContain("<f>")
    const sheets = await readExcelFile(Buffer.from(bytes))
    expect(sheets[0].data[1][0]).toBe("=SUM(A1:A9)")
    expect(sheets[0].data[1][2]).toBe('+cmd|" /C calc"!A0')
    expect(sheets[0].data[2][0]).toBe("@HYPERLINK(1)")
    expect(sheets[0].data[2][2]).toBe("-2+3")
  })

  it("escapes XML characters and drops control characters", async () => {
    const sheets = await readBack([
      { name: 'A & B <tag> "q"', qty: 1, note: "bad\u0001char" },
    ])
    expect(sheets[0].data[1][0]).toBe('A & B <tag> "q"')
    expect(sheets[0].data[1][2]).toBe("badchar")
  })

  it("starts with a ZIP signature and carries a bold header style", () => {
    const bytes = buildXlsx(columns, [])
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04])
    const text = new TextDecoder().decode(bytes)
    expect(text).toContain("<b/>")
    expect(text).toContain('state="frozen"')
  })

  it("names the sheet safely", () => {
    const bytes = buildXlsx(
      columns,
      [],
      "Stock / history: [all] with a very long name indeed"
    )
    const text = new TextDecoder().decode(bytes)
    expect(text).toContain('name="Stock history all with a very l"')
  })
})

describe("zip and helpers", () => {
  it("computes the standard CRC32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926)
  })

  it("builds a readable end-of-central-directory record", () => {
    const zip = buildStoredZip([
      { name: "a.txt", data: new TextEncoder().encode("hello") },
    ])
    const view = new DataView(zip.buffer)
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50)
    expect(view.getUint16(zip.length - 22 + 10, true)).toBe(1)
  })

  it("makes column letters and escapes text", () => {
    expect(columnLetters(0)).toBe("A")
    expect(columnLetters(25)).toBe("Z")
    expect(columnLetters(26)).toBe("AA")
    expect(columnLetters(701)).toBe("ZZ")
    expect(xmlText("a<b&c")).toBe("a&lt;b&amp;c")
  })

  it("names the sheet within Excel's rules", () => {
    expect(sheetName("Stock / counts")).toBe("Stock counts")
    expect(sheetName("'Quoted'")).toBe("Quoted")
    expect(sheetName("History")).toBe("Sheet1")
    expect(sheetName("??")).toBe("Sheet1")
    const long = `${"a".repeat(30)}😀b`
    expect(sheetName(long)).toBe(`${"a".repeat(30)}😀`)
  })
})
