import { describe, expect, it, vi } from "vite-plus/test"
import { readImportFile } from "./import-file"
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
  it("rejects numeric identifiers and ambiguous multi-sheet workbooks", async () => {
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
  })
})
