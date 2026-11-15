import { describe, expect, it } from "vite-plus/test"

import { parseViews, viewSetRefusal } from "./database-views-store"

describe("parseViews", () => {
  it("keeps what reads in a malformed view and drops the rest", () => {
    const [view] = parseViews(
      [
        {
          id: "a",
          name: 42,
          layout: "timeline",
          filters: { status: ["open", 3], bad: "open", empty: [] },
          sort: { column: "name", dir: "sideways" },
          group: 7,
          hidden: ["phone", null, "phone"],
          calcs: { total: "sum", count: "median" },
          collapsed: "all",
          widths: { name: 9999, phone: "wide", total: 10 },
          frozen: {},
          wrap: [1, "notes"],
          order: null,
          labels: { name: "Who", total: 5 },
          rows: ["r1", {}],
          subItems: "yes",
        },
      ],
      false
    )
    expect(view).toEqual({
      id: "a",
      name: "Untitled",
      layout: "table",
      filters: { status: ["open"] },
      sort: null,
      group: null,
      hidden: ["phone"],
      calcs: { total: "sum" },
      collapsed: [],
      widths: { name: 600, total: 80 },
      frozen: null,
      wrap: ["notes"],
      order: [],
      labels: { name: "Who" },
      rows: ["r1"],
    })
  })

  it("leaves out what is not a view, repeated ids and views past 30", () => {
    const many = Array.from({ length: 35 }, (_, index) => ({
      id: `v${index}`,
      name: `View ${index}`,
      layout: "list",
    }))
    const views = parseViews(
      [
        null,
        "view",
        { name: "No id" },
        { id: "x".repeat(65), name: "Long" },
        many[0],
        ...many,
      ],
      false
    )
    expect(views).toHaveLength(30)
    expect(views[0].id).toBe("v0")
    expect(views[1].id).toBe("v1")
  })

  it("marks shared views and keeps a valid sort", () => {
    const [view] = parseViews(
      [
        {
          id: "s",
          name: "  Shop  ",
          layout: "board",
          sort: { column: "date", dir: "desc" },
          subItems: false,
        },
      ],
      true
    )
    expect(view.name).toBe("Shop")
    expect(view.shared).toBe(true)
    expect(view.sort).toEqual({ column: "date", dir: "desc" })
    expect(view.subItems).toBe(false)
  })

  it("reads anything that is not a list as no views", () => {
    expect(parseViews({ id: "a" }, false)).toEqual([])
    expect(parseViews("[]", false)).toEqual([])
  })
})

describe("viewSetRefusal", () => {
  it("passes a set within the server's limits", () => {
    expect(
      viewSetRefusal([{ id: "a", name: "All", layout: "table" }])
    ).toBeNull()
  })

  it("refuses more than 30 views", () => {
    const views = Array.from({ length: 31 }, (_, index) => ({
      id: `v${index}`,
      name: "View",
    }))
    expect(viewSetRefusal(views)).toMatch(/at most 30 views/)
  })

  it("refuses a blank name or one past 60 characters", () => {
    expect(viewSetRefusal([{ id: "a", name: "  " }])).toMatch(/1 to 60/)
    expect(viewSetRefusal([{ id: "a", name: "x".repeat(61) }])).toMatch(
      /1 to 60/
    )
  })

  it("refuses a set past 256 KB", () => {
    expect(
      viewSetRefusal([{ id: "a", name: "Big", order: ["x".repeat(262_144)] }])
    ).toMatch(/too large/)
  })
})

describe("parseViews sort keys and rules", () => {
  it("keeps several sort keys that agree with the single sort", () => {
    const [view] = parseViews(
      [
        {
          id: "a",
          name: "All",
          layout: "table",
          sort: { column: "price", dir: "desc" },
          sorts: [
            { column: "price", dir: "desc" },
            { column: "name", dir: "up" },
            { column: "name", dir: "asc" },
            { column: "price", dir: "asc" },
          ],
        },
      ],
      false
    )
    expect(view.sort).toEqual({ column: "price", dir: "desc" })
    expect(view.sorts).toEqual([
      { column: "price", dir: "desc" },
      { column: "name", dir: "asc" },
    ])
  })

  it("lets the single sort win over a stale list", () => {
    const [view] = parseViews(
      [
        {
          id: "a",
          name: "All",
          layout: "table",
          // An older app changed `sort` and left `sorts` behind.
          sort: { column: "date", dir: "asc" },
          sorts: [
            { column: "price", dir: "desc" },
            { column: "name", dir: "asc" },
          ],
        },
      ],
      false
    )
    expect(view.sort).toEqual({ column: "date", dir: "asc" })
    expect(view).not.toHaveProperty("sorts")
  })

  it("saves no list for one key and no rules when there are none", () => {
    const [view] = parseViews(
      [
        {
          id: "a",
          name: "All",
          layout: "table",
          sorts: [{ column: "name", dir: "asc" }],
          rules: [],
        },
      ],
      false
    )
    expect(view.sort).toEqual({ column: "name", dir: "asc" })
    expect(view).not.toHaveProperty("sorts")
    expect(view).not.toHaveProperty("rules")
  })

  it("keeps readable rules and drops the rest", () => {
    const [view] = parseViews(
      [
        {
          id: "a",
          name: "All",
          layout: "table",
          rules: [
            { id: "r1", column: "price", op: "gt", value: "10", or: false },
            { id: "r1", column: "name", op: "is", value: "dup" },
            { id: "r2", column: "tags", op: "contains_any", value: ["a", 3] },
            { id: "r3", column: "qty", op: "eq", value: Infinity, or: true },
            { id: "r4", column: "", op: "is" },
            { column: "name", op: "is" },
            "rule",
          ],
        },
      ],
      false
    )
    expect(view.rules).toEqual([
      { id: "r1", column: "price", op: "gt", value: "10" },
      { id: "r2", column: "tags", op: "contains_any", value: ["a"] },
      { id: "r3", column: "qty", op: "eq", or: true },
    ])
  })
})
