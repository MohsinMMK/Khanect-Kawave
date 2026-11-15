import { describe, expect, it } from "vite-plus/test"
import { Note01Icon } from "@hugeicons/core-free-icons"

import { clientViewRows } from "@/components/database/database-engine"
import {
  makeView,
  type DatabaseColumn,
} from "@/components/database/database-model"

import {
  byInstant,
  consoleFiltersMatch,
  type ConsoleFilter,
} from "./console-database-model"

/*
 * The Console's lists no longer narrow and sort themselves (`viewOf`): the
 * page gives its toolbar filters as `match` and the shared engine applies
 * the typed rules, the search and the sort.
 */

type Row = {
  id: string
  name: string
  status: "active" | "disabled"
  created_at: string
  seen_at: string | null
}

const STATUS_WORDS = { active: "Active", disabled: "Turned off" } as const

const rows: Row[] = [
  {
    id: "a",
    name: "Sara",
    status: "active",
    created_at: "2026-11-02T15:00:00Z",
    seen_at: null,
  },
  {
    id: "b",
    name: "Omar",
    status: "disabled",
    created_at: "2026-11-02T09:00:00Z",
    seen_at: "2026-11-01T08:00:00Z",
  },
  {
    id: "c",
    name: "Lina",
    status: "active",
    created_at: "2026-10-30T12:00:00Z",
    seen_at: "2026-11-03T08:00:00Z",
  },
]

const columns: DatabaseColumn<Row>[] = [
  {
    id: "name",
    label: "Name",
    type: "text",
    title: true,
    sortable: true,
    value: (row) => row.name,
    icon: Note01Icon,
    width: 160,
    cell: () => null,
  },
  {
    id: "status",
    label: "Status",
    type: "status",
    // The value is the words, as the Console's columns keep them.
    options: [
      { value: "active", label: "Active" },
      { value: "disabled", label: "Turned off" },
    ],
    value: (row) => STATUS_WORDS[row.status],
    icon: Note01Icon,
    width: 160,
    cell: () => null,
  },
  {
    id: "created",
    label: "Created",
    type: "date",
    sortable: true,
    compare: byInstant((row: Row) => row.created_at),
    value: (row) => row.created_at,
    icon: Note01Icon,
    width: 160,
    cell: () => null,
  },
  {
    id: "seen",
    label: "Last seen",
    type: "date",
    sortable: true,
    value: (row) => row.seen_at,
    icon: Note01Icon,
    width: 160,
    cell: () => null,
  },
]

const filters: ConsoleFilter<Row>[] = [
  {
    id: "status",
    label: "Status",
    icon: Note01Icon,
    multiple: true,
    options: [
      { value: "active", label: "Active" },
      { value: "disabled", label: "Turned off" },
    ],
    matches: (row, chosen) => chosen.includes(row.status),
  },
]

const names = (shown: readonly Row[]) => shown.map((row) => row.name)

describe("Console lists on the shared engine", () => {
  const match = consoleFiltersMatch(filters)

  it("keep the rows a view's toolbar filter chose", () => {
    const view = makeView({
      id: "all",
      name: "All",
      layout: "table",
      filters: { status: ["disabled"] },
    })
    expect(names(clientViewRows(rows, columns, view, { match }))).toEqual([
      "Omar",
    ])
  })

  it("test a status rule by its value against the words shown", () => {
    const view = makeView({
      id: "all",
      name: "All",
      layout: "table",
      rules: [{ id: "r1", column: "status", op: "any_of", value: ["active"] }],
    })
    expect(names(clientViewRows(rows, columns, view, { match }))).toEqual([
      "Sara",
      "Lina",
    ])
  })

  it("sort times of one day in order", () => {
    const view = makeView({
      id: "all",
      name: "All",
      layout: "table",
      sort: { column: "created", dir: "asc" },
    })
    expect(names(clientViewRows(rows, columns, view, { match }))).toEqual([
      "Lina",
      "Omar",
      "Sara",
    ])
  })

  it("sort a missing time last in either direction", () => {
    for (const dir of ["asc", "desc"] as const) {
      const view = makeView({
        id: "all",
        name: "All",
        layout: "table",
        sort: { column: "seen", dir },
      })
      expect(names(clientViewRows(rows, columns, view, { match })).at(-1)).toBe(
        "Sara"
      )
    }
  })

  it("search the page's own words", () => {
    const view = makeView({ id: "all", name: "All", layout: "table" })
    expect(
      names(
        clientViewRows(rows, columns, view, {
          match,
          search: "omar",
          searchText: (row) => row.name,
        })
      )
    ).toEqual(["Omar"])
  })
})
