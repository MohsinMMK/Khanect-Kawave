import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { TextFontIcon } from "@hugeicons/core-free-icons"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  makeView,
  shownRows,
  type DatabaseColumn,
  type DatabaseTree,
} from "./database-model"
import { DatabaseRegister } from "./database-register"
import { useDatabaseViews } from "./use-database-views"

type Row = { id: string; name: string; parent: string | null }

const rows: Row[] = [
  { id: "phone", name: "Galaxy S24", parent: null },
  { id: "case", name: "Clear case", parent: null },
]
const items: Record<string, Row[]> = {
  phone: [
    { id: "phone-black", name: "Galaxy S24 Black", parent: "phone" },
    { id: "phone-blue", name: "Galaxy S24 Blue", parent: "phone" },
  ],
}
const rowId = (row: Row) => row.id
/** One level: a product unfolds to its items, an item holds nothing. */
const tree: DatabaseTree<Row> = {
  childrenOf: (row) =>
    row.parent ? null : { noun: ["item", "items"], rows: items[row.id] ?? [] },
}
const columns: DatabaseColumn<Row>[] = [
  {
    id: "name",
    label: "Name",
    icon: TextFontIcon,
    width: 240,
    title: true,
    value: (row) => row.name,
    cell: (row) => <span>{row.name}</span>,
  },
]
const views = [makeView({ id: "all", name: "All", layout: "table" })]

function Register({
  nested = true,
  onOpen = () => {},
}: {
  nested?: boolean
  onOpen?: (row: Row) => void
}) {
  const databaseViews = useDatabaseViews("test.sub-rows.views", views)
  return (
    <DatabaseRegister
      label="Products"
      noun={["product", "products"]}
      views={databaseViews}
      columns={columns}
      rows={rows}
      rowId={rowId}
      rowLabel={(row) => row.name}
      face={(row) => ({ title: row.name })}
      onOpen={onOpen}
      empty="No products"
      tree={nested ? tree : undefined}
    />
  )
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})

describe("shownRows", () => {
  it("lists only register rows without sub-items or with none unfolded", () => {
    expect(
      shownRows(rows, rowId, undefined, ["phone"]).map((r) => r.id)
    ).toEqual(["phone", "case"])
    expect(shownRows(rows, rowId, tree, []).map((r) => r.id)).toEqual([
      "phone",
      "case",
    ])
  })

  it("puts an unfolded row's sub-items right after it", () => {
    expect(shownRows(rows, rowId, tree, ["phone"])).toEqual([
      { row: rows[0], id: "phone", depth: 0, parentId: null },
      { row: items.phone[0], id: "phone-black", depth: 1, parentId: "phone" },
      { row: items.phone[1], id: "phone-blue", depth: 1, parentId: "phone" },
      { row: rows[1], id: "case", depth: 0, parentId: null },
    ])
  })
})

describe("sub-items in the shared table", () => {
  it("keeps a table without sub-items as it was: no fold buttons", () => {
    render(<Register nested={false} />)
    expect(screen.queryByRole("button", { name: /^Show the/ })).toBeNull()
    // The header, two records and the New line.
    expect(screen.getAllByRole("row")).toHaveLength(4)
  })

  it("unfolds a row to its sub-items and folds it again", async () => {
    const user = userEvent.setup()
    render(<Register />)
    const fold = screen.getByRole("button", {
      name: "Show the 2 items of Galaxy S24",
    })
    expect(fold).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("Galaxy S24 Black")).toBeNull()

    await user.click(fold)
    const hide = screen.getByRole("button", {
      name: "Hide the 2 items of Galaxy S24",
    })
    expect(hide).toHaveAttribute("aria-expanded", "true")
    const child = screen.getByText("Galaxy S24 Black").closest("[data-row]")
    expect(child).toHaveAttribute("aria-level", "2")
    // A sub-item has no drag handle and cannot unfold.
    expect(
      within(child as HTMLElement).queryByRole("button", { name: /^Move / })
    ).toBeNull()

    await user.keyboard("{ArrowLeft}")
    expect(screen.queryByText("Galaxy S24 Black")).toBeNull()
    await user.keyboard("{ArrowRight}")
    expect(screen.getByText("Galaxy S24 Blue")).toBeInTheDocument()
  })

  it("folds every register row, never a sub-item", async () => {
    const user = userEvent.setup()
    render(<Register />)
    expect(
      screen.getByRole("button", { name: "Show the 0 items of Clear case" })
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Show the 2 items of Galaxy S24" })
    )
    expect(
      screen.queryByRole("button", { name: /of Galaxy S24 Black$/ })
    ).toBeNull()
  })

  it("ticks shown sub-items with Select all and opens a sub-item", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(<Register onOpen={onOpen} />)
    await user.click(
      screen.getByRole("button", { name: "Show the 2 items of Galaxy S24" })
    )
    await user.click(screen.getByRole("checkbox", { name: "Select all rows" }))
    expect(screen.getByLabelText("4 products selected")).toBeInTheDocument()

    await user.click(
      screen.getByRole("checkbox", { name: "Select Galaxy S24 Blue" })
    )
    expect(screen.getByLabelText("3 products selected")).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: "Open Galaxy S24 Black" })
    )
    expect(onOpen).toHaveBeenCalledWith(items.phone[0])
  })
})
