import { describe, expect, it, vi } from "vite-plus/test"

import {
  makeView,
  type DatabaseColumn,
} from "@/components/database/database-model"
import type { DatabaseViews } from "@/components/database/use-database-views"

import {
  adjustablePatch,
  fixedShapeColumns,
  fixedShapeView,
  fixedShapeViews,
} from "./fixed-shape"

/** A view an older page or another browser saved with a rearranged shape. */
const rearranged = makeView({
  id: "all",
  name: "Account balances",
  layout: "board",
  filters: { nature: ["revenue"] },
  sort: { column: "debit", dir: "desc" },
  group: "nature",
  hidden: ["credit"],
  order: ["credit", "debit"],
  labels: { debit: "Dr" },
  rows: ["a-sales"],
  widths: { account: 320 },
  wrap: ["account"],
  frozen: "account",
})

function fakeViews(): DatabaseViews {
  const method = () => vi.fn()
  return {
    views: [rearranged, { ...rearranged, id: "other", name: "Other" }],
    active: rearranged,
    canShare: true,
    locked: false,
    canAddView: true,
    canShareMore: true,
    select: method(),
    update: method(),
    setFilter: method(),
    clearRules: method(),
    toggleCollapsed: method(),
    toggleHidden: method(),
    setCalc: method(),
    setWidth: method(),
    setFrozen: method(),
    toggleWrap: method(),
    moveColumn: method(),
    setOrder: method(),
    moveRow: method(),
    renameColumn: method(),
    addView: method(),
    duplicate: method(),
    rename: method(),
    setDefault: method(),
    setShared: method(),
    remove: method(),
  } as unknown as DatabaseViews
}

describe("fixedShapeView", () => {
  it("shows the report's own shape and keeps only the viewer's sizing", () => {
    const view = fixedShapeView(rearranged)
    expect(view).toMatchObject({
      layout: "table",
      filters: {},
      sort: null,
      sorts: [],
      rules: [],
      group: null,
      hidden: [],
      order: [],
      labels: {},
      rows: [],
      shape: "fixed",
      widths: { account: 320 },
      wrap: ["account"],
      frozen: "account",
    })
  })
})

describe("adjustablePatch", () => {
  it("keeps widths, wrap, freezing and calculations only", () => {
    expect(
      adjustablePatch({
        widths: { account: 200 },
        wrap: [],
        frozen: null,
        calcs: { debit: "sum" },
        order: ["credit"],
        hidden: ["debit"],
        sort: { column: "debit", dir: "asc" },
        layout: "board",
      })
    ).toEqual({
      widths: { account: 200 },
      wrap: [],
      frozen: null,
      calcs: { debit: "sum" },
    })
  })
})

describe("fixedShapeViews", () => {
  it("offers one locked table view and ignores reshaping", () => {
    const source = fakeViews()
    const views = fixedShapeViews(source)
    expect(views.views).toEqual([views.active])
    expect(views.active.shape).toBe("fixed")
    expect(views).toMatchObject({
      canShare: false,
      locked: true,
      canAddView: false,
      canShareMore: false,
    })

    views.moveColumn("debit", 1, ["account", "debit", "credit"])
    views.setOrder(["credit", "debit"])
    views.toggleHidden("credit")
    views.renameColumn("debit", "Dr")
    views.setFilter("nature", ["asset"])
    views.select("other")
    views.addView("board")
    views.remove()
    expect(source.moveColumn).not.toHaveBeenCalled()
    expect(source.setOrder).not.toHaveBeenCalled()
    expect(source.toggleHidden).not.toHaveBeenCalled()
    expect(source.renameColumn).not.toHaveBeenCalled()
    expect(source.setFilter).not.toHaveBeenCalled()
    expect(source.select).not.toHaveBeenCalled()
    expect(source.addView).not.toHaveBeenCalled()
    expect(source.remove).not.toHaveBeenCalled()

    views.update({ order: ["credit"], group: "nature" })
    expect(source.update).not.toHaveBeenCalled()
    views.update({ widths: { account: 200 }, layout: "board" })
    expect(source.update).toHaveBeenCalledWith({ widths: { account: 200 } })

    views.setWidth("account", 240)
    views.toggleWrap("account")
    views.setFrozen(null)
    expect(source.setWidth).toHaveBeenCalledWith("account", 240)
    expect(source.toggleWrap).toHaveBeenCalledWith("account")
    expect(source.setFrozen).toHaveBeenCalledWith(null)
  })
})

describe("fixedShapeColumns", () => {
  it("takes sorting, filters, grouping, hiding and renaming off every column", () => {
    const column = (
      id: string,
      extra: Partial<DatabaseColumn<{ id: string }>> = {}
    ): DatabaseColumn<{ id: string }> => ({
      id,
      label: id,
      icon: undefined as never,
      width: 120,
      value: (row) => row.id,
      cell: (row) => row.id,
      sortable: true,
      filter: id,
      group: id,
      ...extra,
    })
    const [title, debit] = fixedShapeColumns([
      column("account", { title: true }),
      column("debit"),
    ])
    expect(title).toMatchObject({ sortable: false, filter: undefined })
    expect(title.group).toBeUndefined()
    expect(title.locked).toBeUndefined()
    expect(debit).toMatchObject({ sortable: false, locked: true })
    expect(debit.filter).toBeUndefined()
    expect(debit.group).toBeUndefined()
  })
})
