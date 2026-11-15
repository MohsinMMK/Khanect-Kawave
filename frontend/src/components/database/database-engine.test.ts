import { TextIcon } from "@hugeicons/core-free-icons"
import { describe, expect, it } from "vite-plus/test"

import {
  applyViewRules,
  clientSortKeys,
  clientViewRows,
  ruleChoices,
  ruleColumns,
  ruleSummary,
  searchViewRows,
  sortViewRows,
  splitRules,
} from "./database-engine"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseRule,
  type DatabaseView,
} from "./database-model"

type Item = {
  id: string
  name: string
  price: string
  qty: number | null
  state: string
  tags: string[]
}

const items: Item[] = [
  {
    id: "a",
    name: "Cable",
    price: "15.00",
    qty: 4,
    state: "open",
    tags: ["new"],
  },
  { id: "b", name: "case", price: "9.50", qty: null, state: "paid", tags: [] },
  {
    id: "c",
    name: "Charger",
    price: "15.00",
    qty: 12,
    state: "open",
    tags: ["used"],
  },
  {
    id: "d",
    name: "",
    price: "120.00",
    qty: 1,
    state: "",
    tags: ["new", "used"],
  },
]

const column = (
  id: string,
  extra: Partial<DatabaseColumn<Item>> & Pick<DatabaseColumn<Item>, "value">
): DatabaseColumn<Item> => ({
  id,
  label: id[0].toUpperCase() + id.slice(1),
  icon: TextIcon,
  width: 120,
  cell: () => null,
  sortable: true,
  ...extra,
})

const columns: DatabaseColumn<Item>[] = [
  column("name", { title: true, type: "text", value: (row) => row.name }),
  column("price", { type: "money", money: true, value: (row) => row.price }),
  column("qty", { type: "number", numeric: true, value: (row) => row.qty }),
  column("state", {
    type: "status",
    options: [
      { value: "open", label: "Open" },
      { value: "paid", label: "Paid" },
    ],
    value: (row) => row.state,
  }),
  column("tags", { type: "tags", value: (row) => row.tags }),
  column("plain", { value: (row) => row.id }),
]

const ids = (rows: readonly Item[]) => rows.map((row) => row.id)
const rule = (
  id: string,
  col: string,
  op: string,
  value?: DatabaseRule["value"],
  or?: boolean
): DatabaseRule => ({ id, column: col, op, value, ...(or ? { or } : {}) })
const view = (extra: Partial<DatabaseView>) =>
  makeView({ id: "v", name: "All", layout: "table", ...extra })

describe("clientViewRows", () => {
  it("applies every plain rule together", () => {
    const shown = clientViewRows(
      items,
      columns,
      view({
        rules: [rule("r1", "price", "eq", "15"), rule("r2", "qty", "gt", "5")],
      })
    )
    expect(ids(shown)).toEqual(["c"])
  })

  it("keeps a row that passes any rule of the Or group", () => {
    const shown = clientViewRows(
      items,
      columns,
      view({
        rules: [
          rule("r1", "state", "any_of", ["open"]),
          rule("r2", "tags", "contains_any", ["new"], true),
          rule("r3", "qty", "lt", "2", true),
        ],
      })
    )
    expect(ids(shown)).toEqual(["a"])
  })

  it("ignores incomplete rules and rules on removed columns", () => {
    const shown = clientViewRows(
      items,
      columns,
      view({
        rules: [
          rule("r1", "name", "contains", ""),
          rule("r2", "gone", "is", "x"),
        ],
      })
    )
    expect(ids(shown)).toEqual(["a", "b", "c", "d"])
  })

  it("sorts by several keys, keeping ties in loaded order", () => {
    const sorts = [
      { column: "price", dir: "desc" as const },
      { column: "name", dir: "asc" as const },
    ]
    const shown = clientViewRows(
      items,
      columns,
      view({ sort: sorts[0], sorts })
    )
    expect(ids(shown)).toEqual(["d", "a", "c", "b"])
  })

  it("reads an older view's single sort as one key", () => {
    const shown = clientViewRows(
      items,
      columns,
      view({ sort: { column: "qty", dir: "asc" } })
    )
    // The row without a quantity sorts last.
    expect(ids(shown)).toEqual(["d", "a", "c", "b"])
  })

  it("puts blanks last whichever way a column sorts", () => {
    const down = sortViewRows(items, columns, [{ column: "qty", dir: "desc" }])
    expect(ids(down)).toEqual(["c", "a", "d", "b"])
  })

  it("narrows by the page's match, then the search", () => {
    const shown = clientViewRows(items, columns, view({}), {
      match: (row) => row.id !== "a",
      search: "ch",
    })
    expect(ids(shown)).toEqual(["c"])
  })

  it("can leave rules and sorting to the caller", () => {
    const shown = clientViewRows(
      items,
      columns,
      view({
        sort: { column: "name", dir: "desc" },
        rules: [rule("r1", "qty", "empty")],
      }),
      { skipRules: true, skipSort: true }
    )
    expect(ids(shown)).toEqual(["a", "b", "c", "d"])
  })
})

describe("searchViewRows", () => {
  it("finds rows with every word, case blind", () => {
    expect(ids(searchViewRows(items, columns, "CHARGER 12"))).toEqual(["c"])
    expect(ids(searchViewRows(items, columns, "  "))).toEqual([
      "a",
      "b",
      "c",
      "d",
    ])
  })
})

describe("sortViewRows with a column's own compare", () => {
  const byLength = columns.map((item) =>
    item.id === "name"
      ? {
          ...item,
          compare: (left: Item, right: Item) =>
            left.name.length - right.name.length,
        }
      : item
  )

  it("keeps blanks last in both directions and turns the order round", () => {
    const up = sortViewRows(items, byLength, [{ column: "name", dir: "asc" }])
    expect(ids(up)).toEqual(["b", "a", "c", "d"])
    const down = sortViewRows(items, byLength, [
      { column: "name", dir: "desc" },
    ])
    expect(ids(down)).toEqual(["c", "a", "b", "d"])
  })

  it("reads blanks from the column's own test when it has one", () => {
    const zeroBlank = byLength.map((item) =>
      item.id === "name"
        ? { ...item, blank: (row: Item) => row.id === "a" }
        : item
    )
    const up = sortViewRows(items, zeroBlank, [{ column: "name", dir: "asc" }])
    expect(ids(up)).toEqual(["d", "b", "c", "a"])
  })
})

describe("sortViewRows on dates", () => {
  const dated: DatabaseColumn<{ at: string }>[] = [
    {
      id: "at",
      label: "At",
      icon: TextIcon,
      width: 100,
      type: "date",
      value: (row) => row.at,
      cell: () => null,
    },
  ]

  it("orders times within one shop day", () => {
    const rows = [
      { at: "2026-11-10T12:00:00Z" },
      { at: "2026-11-10T08:00:00Z" },
      { at: "2026-11-09" },
    ]
    const sorted = sortViewRows(rows, dated, [{ column: "at", dir: "asc" }])
    expect(sorted.map((row) => row.at)).toEqual([
      "2026-11-09",
      "2026-11-10T08:00:00Z",
      "2026-11-10T12:00:00Z",
    ])
  })

  it("still tests Is by the shop day", () => {
    const rows = [{ at: "2026-11-10T08:00:00Z" }, { at: "2026-11-11" }]
    const shown = applyViewRules(
      rows,
      dated,
      [{ id: "r", column: "at", op: "is", value: "2026-11-10" }],
      "2026-11-14"
    )
    expect(shown).toEqual([{ at: "2026-11-10T08:00:00Z" }])
  })
})

describe("applyViewRules", () => {
  it("compares dates against an injected today", () => {
    const dated: DatabaseColumn<{ day: string }>[] = [
      {
        id: "day",
        label: "Day",
        icon: TextIcon,
        width: 100,
        type: "date",
        value: (row) => row.day,
        cell: () => null,
      },
    ]
    const rows = [{ day: "2026-11-10" }, { day: "2026-10-01" }]
    const shown = applyViewRules(
      rows,
      dated,
      [{ id: "r", column: "day", op: "past_days", value: 7 }],
      "2026-11-14"
    )
    expect(shown).toEqual([{ day: "2026-11-10" }])
  })
})

describe("splitRules and clientSortKeys", () => {
  const paged = columns.map((item) =>
    item.id === "state" ? { ...item, serverFilter: true } : item
  )

  it("keeps rules the server applies apart from loaded-row rules", () => {
    const { server, client } = splitRules(
      [
        rule("r1", "state", "any_of", ["open"]),
        rule("r2", "qty", "gt", "1"),
        rule("r3", "qty", "gt", ""),
      ],
      paged
    )
    expect(server.map((item) => item.id)).toEqual(["r1"])
    expect(client.map((item) => item.id)).toEqual(["r2"])
  })

  it("sends the Or group only when the server takes every rule in it", () => {
    const both = paged.map((item) =>
      item.id === "qty" ? { ...item, serverFilter: true } : item
    )
    const mixed = [
      rule("r1", "state", "any_of", ["open"], true),
      rule("r2", "name", "contains", "ca", true),
    ]
    expect(splitRules(mixed, paged).client.map((item) => item.id)).toEqual([
      "r1",
      "r2",
    ])
    const served = [
      rule("r1", "state", "any_of", ["open"], true),
      rule("r2", "qty", "gt", "1", true),
    ]
    expect(splitRules(served, both).server.map((item) => item.id)).toEqual([
      "r1",
      "r2",
    ])
  })

  it("keeps a rule the source cannot take on the loaded rows", () => {
    const { server, client } = splitRules(
      [rule("r1", "state", "any_of", ["open"]), rule("r2", "state", "empty")],
      paged,
      (item) => item.op !== "empty"
    )
    expect(server.map((item) => item.id)).toEqual(["r1"])
    expect(client.map((item) => item.id)).toEqual(["r2"])
  })

  it("sorts every key on the loaded rows when the server cannot sort the first", () => {
    const unsorted = paged.map((item) =>
      item.id === "price" ? { ...item, serverSort: false } : item
    )
    const sorts = [
      { column: "price", dir: "asc" as const },
      { column: "name", dir: "asc" as const },
    ]
    expect(clientSortKeys(view({ sort: sorts[0], sorts }), unsorted)).toEqual(
      sorts
    )
  })

  it("leaves the first sort key to the server", () => {
    const sorts = [
      { column: "price", dir: "asc" as const },
      { column: "state", dir: "asc" as const },
      { column: "name", dir: "asc" as const },
    ]
    expect(clientSortKeys(view({ sort: sorts[0], sorts }), paged)).toEqual([
      { column: "name", dir: "asc" },
    ])
  })
})

describe("rule helpers", () => {
  it("offers rules only on typed columns", () => {
    expect(ruleColumns(columns).map((item) => item.id)).not.toContain("plain")
  })

  it("says a rule in words", () => {
    const [name, , qty, state] = columns
    expect(ruleSummary(rule("r", "name", "contains", "red"), name)).toBe(
      "Name contains red"
    )
    expect(ruleSummary(rule("r", "qty", "gte", "5"), qty)).toBe("Qty ≥ 5")
    expect(ruleSummary(rule("r", "state", "any_of", ["paid"]), state)).toBe(
      "State is any of Paid"
    )
    expect(ruleSummary(rule("r", "qty", "empty"), qty)).toBe("Qty is empty")
    expect(ruleSummary(rule("r", "gone", "is", "x"), undefined, "Gone")).toBe(
      "Gone: removed"
    )
  })

  it("lists a column's options, or the loaded rows' values", () => {
    const tags = columns[4]
    expect(ruleChoices(tags, items).map((item) => item.value)).toEqual([
      "new",
      "used",
    ])
    expect(ruleChoices(columns[3]).map((item) => item.label)).toEqual([
      "Open",
      "Paid",
    ])
  })
})
