import { useState } from "react"
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { TextFontIcon } from "@hugeicons/core-free-icons"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  makeView,
  type DatabaseChildrenPage,
  type DatabaseColumn,
  type DatabaseRowDetail,
  type DatabaseTree,
} from "./database-model"
import { DatabaseRegister } from "./database-register"
import { DATABASE_WINDOW_FROM } from "./database-table"
import { DatabaseToolbar } from "./database-toolbar"
import { nameStart } from "./use-unfolded"
import { useDatabaseViews } from "./use-database-views"

/*
 * Nesting in the shared table (13 Nov 2026): a tree of any depth from real
 * parent/child links, lazy branches, add lines, an inner area per row, the
 * per-view Sub-items switch and the row window.
 */

type Row = { id: string; name: string }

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
const rowId = (row: Row) => row.id
const views = [makeView({ id: "all", name: "All", layout: "table" })]

function Register({
  rows,
  tree,
  detail,
  storageKey = "test.tree.views",
  toolbar = false,
}: {
  rows: readonly Row[]
  tree?: DatabaseTree<Row>
  detail?: DatabaseRowDetail<Row>
  storageKey?: string
  toolbar?: boolean
}) {
  const databaseViews = useDatabaseViews(storageKey, views)
  const [search, setSearch] = useState("")
  return (
    <>
      {toolbar ? (
        <DatabaseToolbar
          views={databaseViews}
          columns={columns}
          nesting={Boolean(tree || detail)}
          search={{ value: search, onChange: setSearch, label: "Search" }}
        />
      ) : null}
      <DatabaseRegister
        label="Catalog"
        noun={["brand", "brands"]}
        views={databaseViews}
        columns={columns}
        rows={rows}
        rowId={rowId}
        rowLabel={(row) => row.name}
        face={(row) => ({ title: row.name })}
        onOpen={() => {}}
        empty="No brands"
        tree={tree}
        detail={detail}
      />
    </>
  )
}

function rowOf(name: string) {
  return screen.getByText(name).closest("[data-row]") as HTMLElement
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  sessionStorage.clear()
})

// ---------------------------------------------------------------------------
// A tree held in memory: brand → model → item.

const brands: Row[] = [
  { id: "brand:samsung", name: "Samsung" },
  { id: "brand:apple", name: "Apple" },
]
const models: Record<string, Row[]> = {
  "brand:samsung": [{ id: "model:s24", name: "Galaxy S24" }],
  "brand:apple": [],
}
const itemsOf: Record<string, Row[]> = {
  "model:s24": [
    { id: "item:s24-black", name: "Galaxy S24 Black" },
    { id: "item:s24-blue", name: "Galaxy S24 Blue" },
  ],
}

function memoryTree(onAdd = vi.fn()): DatabaseTree<Row> {
  return {
    childrenOf: (row) => {
      if (row.id.startsWith("brand:")) {
        return {
          noun: ["model", "models"],
          rows: models[row.id],
          add: [{ label: "New model", onSelect: () => onAdd(row.id) }],
        }
      }
      if (row.id.startsWith("model:")) {
        return { noun: ["item", "items"], rows: itemsOf[row.id] }
      }
      return null
    },
  }
}

describe("a tree of any depth", () => {
  it("unfolds three levels, each one step further in", async () => {
    const user = userEvent.setup()
    render(<Register rows={brands} tree={memoryTree()} />)

    expect(rowOf("Samsung")).toHaveAttribute("aria-level", "1")
    expect(rowOf("Samsung")).toHaveAttribute("aria-expanded", "false")
    await user.click(
      screen.getByRole("button", { name: "Show the 1 model of Samsung" })
    )
    expect(rowOf("Samsung")).toHaveAttribute("aria-expanded", "true")
    expect(rowOf("Galaxy S24")).toHaveAttribute("aria-level", "2")

    await user.click(
      screen.getByRole("button", { name: "Show the 2 items of Galaxy S24" })
    )
    const item = rowOf("Galaxy S24 Black")
    expect(item).toHaveAttribute("aria-level", "3")
    // An item holds nothing: no fold button, no aria-expanded.
    expect(item).not.toHaveAttribute("aria-expanded")
    expect(item.style.getPropertyValue("--name-start")).toBe(
      `${nameStart(2)}px`
    )
    // Children follow their parent, before the next top row.
    const names = screen
      .getAllByRole("row")
      .map((row) => row.getAttribute("data-row"))
      .filter(Boolean)
    expect(names).toEqual([
      "brand:samsung",
      "model:s24",
      "item:s24-black",
      "item:s24-blue",
      "brand:apple",
    ])
    // Only top rows move.
    expect(
      within(rowOf("Galaxy S24")).queryByRole("button", { name: /^Move / })
    ).toBeNull()

    // Folding the brand hides every level under it.
    await user.click(
      screen.getByRole("button", { name: "Hide the 1 model of Samsung" })
    )
    expect(screen.queryByText("Galaxy S24 Black")).toBeNull()
  })

  it("shows the add lines under each level, and none where none are passed", async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn()
    render(<Register rows={brands} tree={memoryTree(onAdd)} />)
    await user.click(
      screen.getByRole("button", { name: "Show the 0 models of Apple" })
    )
    expect(screen.getByText("No models yet")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "New model" }))
    expect(onAdd).toHaveBeenCalledWith("brand:apple")

    await user.click(
      screen.getByRole("button", { name: "Show the 1 model of Samsung" })
    )
    await user.click(
      screen.getByRole("button", { name: "Show the 2 items of Galaxy S24" })
    )
    // Models offer "New model"; items pass no add lines.
    expect(screen.getAllByRole("button", { name: "New model" })).toHaveLength(2)
    expect(screen.queryByRole("button", { name: /^New item/ })).toBeNull()
  })

  it("unfolds and folds with → and ← from the row's tick box", async () => {
    const user = userEvent.setup()
    render(<Register rows={brands} tree={memoryTree()} />)
    screen.getByRole("checkbox", { name: "Select Samsung" }).focus()
    await user.keyboard("{ArrowRight}")
    expect(rowOf("Samsung")).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("Galaxy S24")).toBeInTheDocument()
    await user.keyboard("{ArrowLeft}")
    expect(rowOf("Samsung")).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("Galaxy S24")).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// A lazy branch: children come page by page when the row first opens.

function lazyTree(
  fetchPage: (
    parent: string,
    cursor: string | null
  ) => Promise<DatabaseChildrenPage<Row>>,
  key: string
): DatabaseTree<Row> {
  return {
    childrenOf: (row) =>
      row.id.startsWith("brand:")
        ? {
            noun: ["model", "models"],
            load: {
              queryKey: [key, row.id],
              fetchPage: (cursor) => fetchPage(row.id, cursor),
            },
            add: [{ label: "New model", onSelect: () => {} }],
          }
        : null,
  }
}

function modelPage(from: number, count: number, total: number) {
  const rows = Array.from({ length: count }, (_, index) => ({
    id: `model:${from + index}`,
    name: `Model ${from + index}`,
  }))
  const end = from + count
  return { rows, next: end < total ? String(end) : null, total }
}

describe("lazy branches", () => {
  it("shows loading lines, then the first page, then Load more", async () => {
    const user = userEvent.setup()
    // The first page waits until the test lets it through.
    let release = () => {}
    const firstPage = new Promise<void>((resolve) => {
      release = resolve
    })
    const fetchPage = vi.fn(async (_parent: string, cursor: string | null) => {
      if (cursor === null) await firstPage
      return modelPage(Number(cursor ?? 0), 3, 7)
    })
    render(<Register rows={brands} tree={lazyTree(fetchPage, "lazy-1")} />)
    // The count is unknown until the branch loads.
    await user.click(
      screen.getByRole("button", { name: "Show the models of Samsung" })
    )
    expect(screen.getByText("Loading models…")).toBeInTheDocument()
    // No add line while the first page loads.
    expect(screen.queryByRole("button", { name: "New model" })).toBeNull()

    release()
    expect(await screen.findByText("Model 2")).toBeInTheDocument()
    expect(fetchPage).toHaveBeenCalledWith("brand:samsung", null)
    expect(
      screen.getByRole("button", { name: "Hide the 7 models of Samsung" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Model 3")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Load more models" }))
    expect(await screen.findByText("Model 5")).toBeInTheDocument()
    expect(fetchPage).toHaveBeenLastCalledWith("brand:samsung", "3")
    await user.click(screen.getByRole("button", { name: "Load more models" }))
    expect(await screen.findByText("Model 6")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Load more models" })
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: "New model" })
    ).toBeInTheDocument()

    // Folded and opened again, the cached pages show at once. A folded
    // lazy row shows a count only when the page passes one.
    const calls = fetchPage.mock.calls.length
    await user.click(
      screen.getByRole("button", { name: "Hide the 7 models of Samsung" })
    )
    await user.click(
      screen.getByRole("button", { name: "Show the models of Samsung" })
    )
    expect(screen.getByText("Model 6")).toBeInTheDocument()
    expect(fetchPage.mock.calls.length).toBe(calls)
  })

  it("says when a branch could not load and tries again", async () => {
    const user = userEvent.setup()
    let fail = true
    const fetchPage = vi.fn(async () => {
      if (fail) throw new Error("offline")
      return modelPage(0, 2, 2)
    })
    render(<Register rows={brands} tree={lazyTree(fetchPage, "lazy-2")} />)
    await user.click(
      screen.getByRole("button", { name: "Show the models of Samsung" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load models."
    )
    fail = false
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Model 1")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("says when a branch is empty and still offers its add lines", async () => {
    const user = userEvent.setup()
    const fetchPage = vi.fn(async () => ({ rows: [], next: null, total: 0 }))
    render(<Register rows={brands} tree={lazyTree(fetchPage, "lazy-3")} />)
    await user.click(
      screen.getByRole("button", { name: "Show the models of Apple" })
    )
    expect(await screen.findByText("No models yet")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "New model" })
    ).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// An inner area: a row that opens to something other than rows.

describe("row detail", () => {
  const invoices: Row[] = [
    { id: "inv-1", name: "INV-1" },
    { id: "inv-2", name: "INV-2" },
  ]
  const detail: DatabaseRowDetail<Row> = {
    noun: ["line", "lines"],
    has: (row) => row.id === "inv-1",
    count: () => 2,
    render: (row) => <p>The lines of {row.name}</p>,
  }

  it("unfolds a full-width inner area under the row", async () => {
    const user = userEvent.setup()
    render(<Register rows={invoices} detail={detail} />)
    // `has` keeps the fold button off rows with nothing inside.
    expect(screen.queryByRole("button", { name: /lines of INV-2$/ })).toBeNull()
    await user.click(
      screen.getByRole("button", { name: "Show the 2 lines of INV-1" })
    )
    const region = screen.getByRole("region", { name: "Lines of INV-1" })
    expect(region).toHaveTextContent("The lines of INV-1")
    await user.click(
      screen.getByRole("button", { name: "Hide the 2 lines of INV-1" })
    )
    expect(screen.queryByRole("region", { name: "Lines of INV-1" })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The per-view Sub-items switch.

describe("the Sub-items switch", () => {
  it("shows only on a page that nests rows", async () => {
    const user = userEvent.setup()
    render(<Register rows={brands} toolbar />)
    await user.click(screen.getByRole("button", { name: "View settings" }))
    expect(await screen.findByRole("menu")).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitemcheckbox", { name: "Sub-items" })
    ).toBeNull()
  })

  it("turns nesting off for the view and keeps that choice", async () => {
    const user = userEvent.setup()
    const { unmount } = render(
      <Register rows={brands} tree={memoryTree()} toolbar />
    )
    await user.click(
      screen.getByRole("button", { name: "Show the 1 model of Samsung" })
    )
    expect(screen.getByText("Galaxy S24")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "View settings" }))
    const toggle = await screen.findByRole("menuitemcheckbox", {
      name: "Sub-items",
    })
    expect(toggle).toHaveAttribute("aria-checked", "true")
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-checked", "false")
    await user.keyboard("{Escape}")

    // Off: every row flat, with no fold buttons and no levels.
    expect(
      screen.queryByRole("button", { name: /^(Show|Hide) the/ })
    ).toBeNull()
    expect(screen.queryByText("Galaxy S24")).toBeNull()
    expect(rowOf("Samsung")).not.toHaveAttribute("aria-level")

    // Saved with the view.
    unmount()
    render(<Register rows={brands} tree={memoryTree()} toolbar />)
    expect(screen.queryByRole("button", { name: /^Show the/ })).toBeNull()
    await user.click(screen.getByRole("button", { name: "View settings" }))
    await user.click(
      await screen.findByRole("menuitemcheckbox", { name: "Sub-items" })
    )
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("button", { name: "Show the 1 model of Samsung" })
    ).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// The row window: past `DATABASE_WINDOW_FROM` lines, only those on screen.

function manyRows(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `brand:${index}`,
    name: `Brand ${index}`,
  }))
}

function drawnRows() {
  return document.querySelectorAll("[data-row]").length
}

describe("the row window", () => {
  it("starts past 80 lines", () => {
    expect(DATABASE_WINDOW_FROM).toBe(80)
  })

  it("draws every row where nothing can be measured (jsdom)", () => {
    render(<Register rows={manyRows(200)} />)
    expect(drawnRows()).toBe(200)
  })

  it("draws only the rows on screen once the frame has a height", async () => {
    // Give the scroll frame a 400px window and every line a 36px height.
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.slot === "database-scroll" ? 400 : 0
      }
    )
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.slot === "database-scroll" ? 800 : 0
      }
    )
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.slot === "database-scroll"
          ? 400
          : this.hasAttribute("data-index")
            ? 36
            : 0
      }
    )
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.slot === "database-scroll" ? 800 : 0
      }
    )
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const height = this.hasAttribute("data-index") ? 36 : 0
        return new DOMRect(0, 0, 800, height)
      }
    )

    const user = userEvent.setup()
    const fetchPage = vi.fn(async () => modelPage(0, 500, 500))
    render(
      <Register rows={manyRows(100)} tree={lazyTree(fetchPage, "window-1")} />
    )
    await waitFor(() => expect(drawnRows()).toBeLessThan(60))
    expect(drawnRows()).toBeGreaterThan(0)

    // A 500-row branch never mounts more than the window either.
    await user.click(
      screen.getByRole("button", { name: "Show the models of Brand 0" })
    )
    await act(async () => {
      await fetchPage.mock.results[0]?.value
    })
    await waitFor(() => expect(screen.getByText("Model 0")).toBeInTheDocument())
    expect(drawnRows()).toBeLessThan(60)
    expect(screen.queryByText("Model 499")).toBeNull()
  })
})
