import { TableIcon } from "@hugeicons/core-free-icons"
import { describe, expect, it } from "vite-plus/test"

import { viewChanges } from "./database-bar-model"
import { makeView, type DatabaseColumn } from "./database-model"
import type { DatabaseViews } from "./use-database-views"

type Row = { id: string }

const COLUMNS: DatabaseColumn<Row>[] = ["name", "phone", "notes"].map((id) => ({
  id,
  label: id,
  icon: TableIcon,
  width: 120,
  title: id === "name",
  value: (row) => row.id,
  cell: () => null,
}))

function barViews(
  active: Partial<Parameters<typeof makeView>[0]>,
  starting: Partial<Parameters<typeof makeView>[0]> | null
) {
  const base = { id: "all", name: "All", layout: "table" as const }
  return {
    active: makeView({ ...base, ...active }),
    starting: starting ? makeView({ ...base, ...starting }) : null,
  } as unknown as DatabaseViews
}

describe("what View settings marks as changed", () => {
  it("marks nothing on the view as the page set it up", () => {
    const views = barViews({ hidden: ["notes"] }, { hidden: ["notes"] })
    expect(viewChanges(views, COLUMNS, false)).toEqual([])
  })

  it("names shown or hidden properties and grouping", () => {
    const views = barViews({ hidden: ["phone"], group: "status" }, {})
    expect(viewChanges(views, COLUMNS, false)).toEqual([
      "1 property shown or hidden",
      "grouped",
    ])
  })

  it("names sub-items turned off on a nesting table", () => {
    const views = barViews({ subItems: false }, {})
    expect(viewChanges(views, COLUMNS, true)).toEqual(["sub-items off"])
    expect(viewChanges(views, COLUMNS, false)).toEqual([])
  })

  it("compares a view the person added with a blank one", () => {
    const views = barViews({ hidden: ["phone"] }, null)
    expect(viewChanges(views, COLUMNS, false)).toEqual([
      "1 property shown or hidden",
    ])
  })
})
