import { describe, expect, it } from "vite-plus/test"

import {
  makeView,
  type DatabaseRule,
} from "@/components/database/database-model"

import { tradeInColumns, tradeInQueryOf } from "./trade-in-database"

const TODAY = "2026-11-13"

function view(
  filters: Record<string, string[]> = {},
  rules: DatabaseRule[] = []
) {
  return makeView({ id: "v", name: "View", layout: "table", filters, rules })
}

describe("trade-in server query", () => {
  it("asks for newest first with no dates by default", () => {
    expect(tradeInQueryOf(view(), "", TODAY)).toEqual({
      status: undefined,
      search: "",
      sort: "date_desc",
    })
  })

  it("narrows a Date chip's range by the Date rules", () => {
    const query = tradeInQueryOf(
      view({ date: ["this-month"] }, [
        { id: "r1", column: "date", op: "on_or_before", value: "2026-11-10" },
      ]),
      "",
      TODAY
    )
    expect([query.from, query.to]).toEqual(["2026-11-01", "2026-11-10"])
  })

  it("asks for the one status a Status rule leaves", () => {
    const ruled = (value: string[]) =>
      tradeInQueryOf(
        view({}, [{ id: "r1", column: "status", op: "any_of", value }]),
        "",
        TODAY
      ).status
    expect(ruled(["cancelled"])).toBe("cancelled")
    expect(ruled(["posted", "cancelled"])).toBeUndefined()
  })
})

describe("trade-in columns", () => {
  it("types every column and lets the server filter Date and Status", () => {
    const columns = tradeInColumns()
    expect(columns.every((column) => Boolean(column.type))).toBe(true)
    expect(
      columns.filter((column) => column.serverFilter).map((column) => column.id)
    ).toEqual(["date", "status"])
  })
})
