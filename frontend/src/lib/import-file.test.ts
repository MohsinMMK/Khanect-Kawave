import { describe, expect, it, vi } from "vite-plus/test"
import { parseCsvRecords, readImportFile } from "./import-file"
const { readExcelFile } = vi.hoisted(() => ({ readExcelFile: vi.fn() }))
vi.mock("read-excel-file/browser", () => ({ default: readExcelFile }))

describe("import file reader", () => {
  it("rejects unsupported or oversized files", async () => {
    await expect(readImportFile(new File(["x"], "data.xls"))).rejects.toThrow(
      "CSV or Excel"
    )
    await expect(
      readImportFile(
        new File([new Uint8Array(5 * 1024 * 1024 + 1)], "data.csv")
      )
    ).rejects.toThrow("5 MB")
  })
  it("converts an Excel sheet without losing quoted text or leading zeros", async () => {
    readExcelFile.mockResolvedValue([
      {
        sheet: "Data",
        data: [
          ["sku", "name"],
          ["00123", 'A "quoted" item'],
        ],
      },
    ])
    expect(await readImportFile(new File([], "data.xlsx"))).toBe(
      '"sku","name"\n"00123","A ""quoted"" item"'
    )
  })
  it("rejects numeric identifiers, ambiguous multi-sheet workbooks and worksheets beyond 500 data rows", async () => {
    readExcelFile.mockResolvedValue([
      { sheet: "Data", data: [["barcode"], [123]] },
    ])
    await expect(readImportFile(new File([], "data.xlsx"))).rejects.toThrow(
      "format barcode as text"
    )
    readExcelFile.mockResolvedValue([
      { sheet: "One", data: [] },
      { sheet: "Two", data: [] },
    ])
    await expect(readImportFile(new File([], "data.xlsx"))).rejects.toThrow(
      "one worksheet"
    )

    readExcelFile.mockResolvedValue([
      {
        sheet: "Data",
        data: [
          ["display_name"],
          ...Array.from({ length: 501 }, (_, index) => [`Name ${index}`]),
        ],
      },
    ])
    await expect(readImportFile(new File([], "data.xlsx"))).rejects.toThrow(
      "500 data rows"
    )
  })
})

describe("CSV parser hardening", () => {
  it("strips a leading BOM and handles CRLF and a final lone CR without shifting values or line numbers", () => {
    const bom = parseCsvRecords("\uFEFFdisplay_name,role,notes\nA,customer,\n")
    expect(bom[0]).toEqual({
      values: ["display_name", "role", "notes"],
      line: 1,
    })
    expect(bom[1]).toEqual({ values: ["A", "customer", ""], line: 2 })

    expect(parseCsvRecords('a,b\r\n"x, y",00123\r\n')).toEqual([
      { values: ["a", "b"], line: 1 },
      { values: ["x, y", "00123"], line: 2 },
    ])

    expect(parseCsvRecords('name,code\r\n"Ali","007"\r')).toEqual([
      { values: ["name", "code"], line: 1 },
      { values: ["Ali", "007"], line: 2 },
    ])
    expect(parseCsvRecords('"x"\r')).toEqual([{ values: ["x"], line: 1 }])
    expect(() => parseCsvRecords('"x"\ry')).toThrow(
      "Unexpected content after closing quote on line 1"
    )
  })

  it("preserves leading zeros and multiline fields with source line numbers", () => {
    const records = parseCsvRecords(
      'sku,notes\n"00123","Line one\nLine two"\n00456,plain\n'
    )
    expect(records).toHaveLength(3)
    expect(records[1]).toEqual({
      values: ["00123", "Line one\nLine two"],
      line: 2,
    })
    expect(records[2]).toEqual({ values: ["00456", "plain"], line: 4 })
  })

  it("rejects trailing junk after a closing quote and unclosed quotes, and skips blank lines keeping physical line numbers", () => {
    expect(() => parseCsvRecords('a,b\n"ok"junk,2\n')).toThrow(/closing quote/)
    expect(() => parseCsvRecords('a,b\n"ok" ,2\n')).toThrow(/closing quote/)
    expect(() => parseCsvRecords('a,b\n"ok"\rjunk,2\n')).toThrow(
      /closing quote/
    )
    expect(parseCsvRecords('a,b\r\n"ok",2\r\n')).toEqual([
      { values: ["a", "b"], line: 1 },
      { values: ["ok", "2"], line: 2 },
    ])
    expect(() => parseCsvRecords('a,b\n"ok""extra",2\n')).not.toThrow()
    expect(() => parseCsvRecords('a,b\n"ok,2\n')).toThrow(/Unclosed quoted/)

    const records = parseCsvRecords("a,b\n\n1,2\n   \n3,4")
    expect(records).toEqual([
      { values: ["a", "b"], line: 1 },
      { values: ["1", "2"], line: 3 },
      { values: ["3", "4"], line: 5 },
    ])
  })

  it("enforces the 500 data-row cap while parsing without counting blank lines", () => {
    const fitting = `a,b\n${"1,2\n".repeat(500)}`
    expect(parseCsvRecords(fitting)).toHaveLength(501)
    expect(() => parseCsvRecords(`${fitting}3,4\n`)).toThrow("1–500")
    expect(parseCsvRecords(`${fitting}\n\n`)).toHaveLength(501)
  })
})
