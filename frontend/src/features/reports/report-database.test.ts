import { describe, expect, it } from "vite-plus/test"

import {
  searchViewRows,
  sortViewRows,
} from "@/components/database/database-engine"
import { formatBusinessDate, formatShop } from "@/lib/shop-time"
import type { OperationalReportRow } from "@/lib/types"

import {
  reportColumns,
  reportExportColumns,
  reportFace,
  reportSearchText,
} from "./report-database"

const dues = [
  { due_on: "2026-11-02", party_name: "Later" },
  { due_on: "2026-10-01", party_name: "Sooner" },
] as unknown as OperationalReportRow[]

describe("report dates", () => {
  const columns = reportColumns("dues", true)

  it("sort by the business date but read and download as the shop reads them", () => {
    const sorted = sortViewRows(dues, columns, [{ column: "due", dir: "asc" }])
    expect(sorted.map((row) => row.party_name)).toEqual(["Sooner", "Later"])
    const due = reportExportColumns(columns).find(
      (column) => column.header === "Due"
    )
    expect(due?.value(dues[1])).toBe(formatBusinessDate("2026-10-01"))
    expect(reportFace("dues")(dues[1]).subtitle).toBe(
      `Due ${formatBusinessDate("2026-10-01")}`
    )
  })

  it("find a row by the date words on screen", () => {
    const shown = formatBusinessDate("2026-10-01")
    expect(
      searchViewRows(dues, columns, shown, reportSearchText(columns))
    ).toEqual([dues[1]])
  })

  it("sort a row without a due date last either way", () => {
    const rows = [
      { due_on: null, party_name: "Never" },
      ...dues,
    ] as unknown as OperationalReportRow[]
    for (const dir of ["asc", "desc"] as const) {
      const sorted = sortViewRows(rows, columns, [{ column: "due", dir }])
      expect(sorted.at(-1)?.party_name).toBe("Never")
    }
  })

  it("show an audit time in the shop's time zone", () => {
    const audit = [
      { occurred_at: "2026-10-14T11:05:00Z", action: "Edited" },
    ] as unknown as OperationalReportRow[]
    const when = reportExportColumns(reportColumns("audit", true)).find(
      (column) => column.header === "When"
    )
    expect(when?.value(audit[0])).toBe(formatShop("2026-10-14T11:05:00Z"))
  })
})

describe("report column types", () => {
  it("type every column so the engine sorts and filters it", () => {
    for (const kind of [
      "sales",
      "purchases",
      "returns",
      "dues",
      "shifts",
      "audit",
      "stock_age",
    ] as const) {
      for (const column of reportColumns(kind, true))
        expect(column.type, `${kind} ${column.id}`).toBeDefined()
    }
  })

  it("list every due status with its tone", () => {
    const status = reportColumns("dues", true).find(
      (column) => column.id === "status"
    )
    expect(status?.type).toBe("status")
    expect(status?.options?.map((option) => option.value)).toEqual([
      "overdue",
      "due_today",
      "upcoming",
      "unavailable",
    ])
  })

  it("name a return's kind in plain words, never the raw document type", () => {
    const kind = reportColumns("returns", true).find(
      (column) => column.id === "kind"
    )
    const row = (doc_type: string) =>
      ({ doc_type }) as unknown as OperationalReportRow
    expect(kind?.value(row("sale_return"))).toBe("Customer return")
    expect(kind?.value(row("purchase_return"))).toBe("Supplier return")
  })

  it("download a quantity with its units", () => {
    const row = {
      quantity: "24",
      base_unit_symbol: "pcs",
    } as unknown as OperationalReportRow
    const quantity = reportExportColumns(reportColumns("sales", true)).find(
      (column) => column.header === "Quantity"
    )
    expect(quantity?.value(row)).toBe("24 pcs")
  })
})

describe("report money columns", () => {
  it("work their footer figures exactly", () => {
    const net = reportColumns("sales", true).find(
      (column) => column.id === "net"
    )
    expect(net?.money).toBe(true)
    expect(net?.locked).toBeUndefined()
  })
})
