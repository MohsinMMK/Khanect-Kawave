import { describe, expect, it } from "vite-plus/test"

import {
  calcLabel,
  calcShort,
  calcsFor,
  calculate,
  columnType,
  copyAs,
  databaseExportColumns,
  fixedShape,
  formatCalc,
  makeView,
  patchView,
  sortsPatch,
  viewColumns,
  viewRows,
  viewSorts,
  type DatabaseColumn,
} from "./database-model"

const rows = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }]
const rowId = (row: { id: string }) => row.id
const ids = (list: readonly { id: string }[]) => list.map(rowId)

describe("viewRows", () => {
  it("keeps the loaded order when the view names no rows", () => {
    const view = makeView({ id: "v", name: "All", layout: "table" })
    expect(ids(viewRows(rows, rowId, view))).toEqual(["a", "b", "c", "d"])
  })

  it("puts the view's own order first and keeps the rest in loaded order", () => {
    const view = makeView({
      id: "v",
      name: "All",
      layout: "table",
      rows: ["c", "a"],
    })
    expect(ids(viewRows(rows, rowId, view))).toEqual(["c", "a", "b", "d"])
  })

  it("ignores rows the view names that are not loaded", () => {
    const view = makeView({
      id: "v",
      name: "All",
      layout: "table",
      rows: ["gone", "d"],
    })
    expect(ids(viewRows(rows, rowId, view))).toEqual(["d", "a", "b", "c"])
  })

  it("leaves a sorted view in its loaded order", () => {
    const view = makeView({
      id: "v",
      name: "All",
      layout: "table",
      rows: ["d", "c"],
      sort: { column: "name", dir: "asc" },
    })
    expect(ids(viewRows(rows, rowId, view))).toEqual(["a", "b", "c", "d"])
  })
})

describe("formatCalc", () => {
  const plain = {
    id: "qty",
    label: "Qty",
  } as unknown as DatabaseColumn<unknown>
  const money = {
    id: "cost",
    label: "Cost",
    format: (value: number) => value.toFixed(2),
  } as unknown as DatabaseColumn<unknown>

  it("gives a column's own format the unrounded sum and average", () => {
    expect(formatCalc(money, "sum", 10.256)).toBe("10.26")
    expect(formatCalc(money, "average", 3.333)).toBe("3.33")
  })

  it("shows a plain number with float noise rounded away", () => {
    expect(formatCalc(plain, "sum", 10.256)).toBe("10.256")
    expect(formatCalc(plain, "sum", 0.1 + 0.2)).toBe("0.3")
    expect(formatCalc(plain, "average", 3.3333)).toBe("3.33")
  })

  it("reads an exact money figure in the shop currency", () => {
    expect(formatCalc(money, "sum", "1200.50")).toBe("QAR 1,200.50")
  })

  it("leaves counts whole and shows an empty result as a dash", () => {
    expect(formatCalc(money, "count", 4)).toBe("4")
    expect(formatCalc(money, "sum", null)).toBe("—")
  })
})

type Line = { id: string; amount: string | number | null; status: string }

const amountColumn = (
  extra: Partial<DatabaseColumn<Line>> = {}
): DatabaseColumn<Line> =>
  ({
    id: "amount",
    label: "Amount",
    width: 120,
    money: true,
    value: (row: Line) => row.amount,
    cell: () => null,
    ...extra,
  }) as unknown as DatabaseColumn<Line>

describe("money footer figures", () => {
  const lines: Line[] = [
    { id: "a", amount: "0.10", status: "paid" },
    { id: "b", amount: 0.2, status: "paid" },
    { id: "c", amount: "0.05", status: "cancelled" },
    { id: "d", amount: null, status: "paid" },
  ]

  it("sums decimal strings and numbers exactly", () => {
    const column = amountColumn()
    expect(calculate(lines, column, "sum")).toBe("0.35")
    expect(formatCalc(column, "sum", calculate(lines, column, "sum"))).toBe(
      "QAR 0.35"
    )
  })

  it("rounds the average half away from zero and finds the lowest and highest", () => {
    const column = amountColumn()
    // (0.10 + 0.20 + 0.05) / 3 = 0.11666…
    expect(calculate(lines, column, "average")).toBe("0.12")
    expect(calculate(lines, column, "min")).toBe("0.05")
    expect(calculate(lines, column, "max")).toBe("0.20")
  })

  it("leaves rows outside inCalc out of the figures but still counts them", () => {
    const column = amountColumn({ inCalc: (row) => row.status !== "cancelled" })
    expect(calculate(lines, column, "sum")).toBe("0.30")
    expect(calculate(lines, column, "min")).toBe("0.10")
    expect(calculate(lines, column, "count")).toBe(4)
  })

  it("offers no Sum or Average for a noSum column", () => {
    const column = amountColumn({ noSum: true })
    expect(calcsFor(column)).not.toContain("sum")
    expect(calcsFor(column)).not.toContain("average")
    expect(calcsFor(column)).toContain("max")
    expect(calculate(lines, column, "sum")).toBeNull()
  })

  it("says when a Sum or Average covers the loaded rows only", () => {
    expect(calcLabel("sum", true)).toBe("Sum of loaded rows")
    expect(calcLabel("average", true)).toBe("Average of loaded rows")
    expect(calcLabel("max", true)).toBe("Highest")
    expect(calcLabel("sum", false)).toBe("Sum")
    expect(calcShort("sum", true)).toBe("Sum (loaded)")
  })
})

describe("locked columns", () => {
  const columns = [
    amountColumn({ id: "name", label: "Name", title: true }),
    amountColumn({ id: "debit", label: "Debit", locked: true }),
    amountColumn({ id: "memo", label: "Memo" }),
  ]
  const view = makeView({
    id: "v",
    name: "All",
    layout: "table",
    hidden: ["debit", "memo"],
    labels: { debit: "Money out", memo: "Note" },
  })

  it("ignore a view's hide and rename", () => {
    const shown = viewColumns(columns, view)
    expect(shown.map((column) => column.id)).toEqual(["name", "debit"])
    expect(shown.find((column) => column.id === "debit")?.label).toBe("Debit")
  })

  it("download under their own label", () => {
    const headers = databaseExportColumns(
      viewColumns(columns, { ...view, hidden: [] })
    ).map((column) => column.header)
    expect(headers).toEqual(["Name", "Debit", "Note"])
  })
})

describe("downloads", () => {
  type Job = { state: string; tags: string[] }
  const options = [
    { value: "open", label: "Open" },
    { value: "paid", label: "Paid in full" },
  ]
  const jobColumns = [
    {
      id: "state",
      label: "State",
      width: 120,
      type: "status",
      options,
      value: (row: Job) => row.state,
      cell: () => null,
    },
    {
      id: "tags",
      label: "Tags",
      width: 120,
      type: "tags",
      options,
      value: (row: Job) => row.tags,
      cell: () => null,
    },
  ] as unknown as DatabaseColumn<Job>[]

  it("write option labels, not stored values", () => {
    const [state, tags] = databaseExportColumns(jobColumns)
    const row = { state: "paid", tags: ["open", "other"] }
    expect(state.value(row)).toBe("Paid in full")
    expect(tags.value(row)).toBe("Open, other")
  })
})

describe("sort keys and rules on a view", () => {
  const base = makeView({ id: "v", name: "All", layout: "table" })
  const price = { column: "price", dir: "desc" as const }
  const name = { column: "name", dir: "asc" as const }

  it("reads an older single sort as one key", () => {
    expect(viewSorts(base)).toEqual([])
    expect(viewSorts({ ...base, sort: price })).toEqual([price])
  })

  it("keeps sort as the first key when sort keys change", () => {
    const next = patchView(base, sortsPatch([price, name]))
    expect(next.sort).toEqual(price)
    expect(viewSorts(next)).toEqual([price, name])
  })

  it("saves one key as a plain sort, as an older view did", () => {
    const next = patchView(base, sortsPatch([name]))
    expect(next).toEqual({ ...base, sort: name })
    expect(patchView(next, sortsPatch([]))).toEqual(base)
  })

  it("drops the list when code that knows one sort changes it", () => {
    const sorted = patchView(base, sortsPatch([price, name]))
    const next = patchView(sorted, { sort: name })
    expect(next).not.toHaveProperty("sorts")
    expect(viewSorts(next)).toEqual([name])
  })

  it("trusts sort over a list that disagrees with it", () => {
    expect(viewSorts({ ...base, sort: name, sorts: [price, name] })).toEqual([
      name,
    ])
  })

  it("drops an empty rule list", () => {
    const ruled = patchView(base, {
      rules: [{ id: "r", column: "name", op: "empty" }],
    })
    expect(ruled.rules).toHaveLength(1)
    expect(patchView(ruled, { rules: [] })).toEqual(base)
  })

  it("knows a fixed-shape view", () => {
    expect(fixedShape(base)).toBe(false)
    expect(fixedShape({ ...base, shape: "fixed" })).toBe(true)
  })
})

describe("columnType", () => {
  it("uses the column's own type, else money, numeric or text", () => {
    expect(columnType({ type: "date", numeric: true })).toBe("date")
    expect(columnType({ money: true, numeric: true })).toBe("money")
    expect(columnType({ numeric: true })).toBe("number")
    expect(columnType({})).toBe("text")
  })
})

describe("copyAs", () => {
  it("marks only the named built-in columns, with the server's field", () => {
    const columns = copyAs(
      "customer",
      [
        amountColumn({ id: "name", label: "Name", title: true }),
        amountColumn({ id: "group", label: "Group" }),
        amountColumn({ id: "sku", label: "SKU" }),
      ],
      { group: "group", sku: "code" }
    )
    expect(columns.map((column) => column.copy)).toEqual([
      undefined,
      { kind: "customer", field: "group" },
      { kind: "customer", field: "code" },
    ])
  })
})
