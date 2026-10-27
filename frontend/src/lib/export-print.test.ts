import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { buildPrintTable, printTable, PRINT_ROOT_CLASS } from "./export-print"

type Row = { name: string; total: number }
const columns = [
  { header: "Name", value: (row: Row) => row.name },
  { header: "Total", value: (row: Row) => row.total },
]

afterEach(() => {
  document.body.innerHTML = ""
  document.title = ""
})

describe("print table", () => {
  it("builds the shop name, title, date, header and rows with text only", () => {
    const root = buildPrintTable(document, {
      shopName: "Al Noor Mobiles",
      title: "Invoices",
      date: "Printed 2026-10-27",
      note: "Showing first 1,000",
      columns,
      rows: [
        { name: "<img src=x onerror=alert(1)>", total: 12.5 },
        { name: "متجر النور", total: 3 },
      ],
    })
    expect(root.className).toBe(PRINT_ROOT_CLASS)
    expect(root.querySelector("h1")?.textContent).toBe("Invoices")
    expect(root.textContent).toContain("Al Noor Mobiles")
    expect(root.textContent).toContain("Printed 2026-10-27")
    expect(root.textContent).toContain("Showing first 1,000")
    expect(
      Array.from(root.querySelectorAll("th")).map((cell) => cell.textContent)
    ).toEqual(["Name", "Total"])
    const cells = Array.from(root.querySelectorAll("tbody td"))
    expect(cells.map((cell) => cell.textContent)).toEqual([
      "<img src=x onerror=alert(1)>",
      "12.5",
      "متجر النور",
      "3",
    ])
    // Cell text is never parsed as HTML, and each cell picks its own direction.
    expect(root.querySelector("img")).toBeNull()
    expect(cells[2].getAttribute("dir")).toBe("auto")
  })

  it("prints once, names the page for Save as PDF and cleans up after printing", () => {
    document.title = "Khanect Kawave"
    const print = vi.fn(() => {
      expect(document.querySelectorAll(`.${PRINT_ROOT_CLASS}`)).toHaveLength(1)
      expect(document.title).toBe("invoices-2026-10-27")
    })
    vi.spyOn(window, "print").mockImplementation(print)
    // A stale block from an earlier print is replaced, not stacked.
    const args = {
      shopName: "Shop",
      title: "Invoices",
      date: "d",
      documentTitle: "invoices-2026-10-27",
      columns,
      rows: [{ name: "A", total: 1 }],
    }
    printTable(args)
    printTable(args)
    expect(print).toHaveBeenCalledTimes(2)
    window.dispatchEvent(new Event("afterprint"))
    expect(document.querySelectorAll(`.${PRINT_ROOT_CLASS}`)).toHaveLength(0)
    expect(document.title).toBe("Khanect Kawave")
  })
})
