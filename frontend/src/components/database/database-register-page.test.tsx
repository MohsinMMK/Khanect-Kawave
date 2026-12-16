import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useEffect, useState, type ComponentProps } from "react"
import { Calendar03Icon } from "@hugeicons/core-free-icons"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { SheetLayoutMenu } from "@/components/record-sheet-parts"
import { SidebarProvider } from "@/components/ui/sidebar"
import { openToolbarSearch } from "@/test/toolbar-search"

import { DatabaseReadCell } from "./database-cells"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseView,
} from "./database-model"
import { DatabaseFigures } from "./database-figures"
import { DatabasePeek } from "./database-page"
import { DatabaseRegisterPage } from "./database-register-page"
import type { DatabasePage } from "./use-database-pages"
import type {
  DatabaseRecordSlot,
  DatabaseTotalsSourceProps,
} from "./use-database-register-page"
import { resetDatabaseViewsForTests } from "./database-views-store"

/*
 * The register page every record list shares: view tabs, search, filter,
 * sort, the open record (side peek or full page, previous and next), New,
 * Load more, board lanes and the load messages. A screen's own test only
 * checks what that screen adds: its columns, its server query, its rules.
 */

type Thing = { id: string; name: string; status: string; amount: number }
type ThingSearch = { q?: string; create?: boolean; thing?: string }
type ThingQuery = { status?: string; q?: string }

const THINGS: Thing[] = [
  { id: "t1", name: "Alpha", status: "open", amount: 300 },
  { id: "t2", name: "Bravo", status: "closed", amount: 90 },
  { id: "t3", name: "Charlie", status: "open", amount: 180 },
]

const STATUS: readonly DatabaseOption[] = [
  { value: "open", label: "Open", tone: "success" },
  { value: "closed", label: "Closed", tone: "secondary" },
]

const VIEWS_KEY = "kawave.test.things.views.v1"
const LAYOUT_KEY = "kawave.test.things.sheet-layout"

const VIEWS: readonly DatabaseView[] = [
  makeView({ id: "all", name: "All things", layout: "table" }),
  makeView({
    id: "closed",
    name: "Closed things",
    layout: "table",
    filters: { status: ["closed"] },
  }),
  makeView({ id: "board", name: "By status", layout: "board" }),
]

const COLUMNS: DatabaseColumn<Thing>[] = [
  {
    id: "name",
    label: "Name",
    icon: Calendar03Icon,
    width: 240,
    title: true,
    sortable: true,
    value: (row) => row.name,
    cell: (row) => <DatabaseReadCell>{row.name}</DatabaseReadCell>,
  },
  {
    id: "amount",
    label: "Amount",
    icon: Calendar03Icon,
    width: 120,
    sortable: true,
    numeric: true,
    value: (row) => row.amount,
    cell: (row) => <DatabaseReadCell numeric>{row.amount}</DatabaseReadCell>,
  },
  {
    id: "status",
    label: "Status",
    icon: Calendar03Icon,
    width: 120,
    filter: "status",
    group: "status",
    value: (row) => row.status,
    cell: (row) => <DatabaseReadCell>{row.status}</DatabaseReadCell>,
  },
]

const FILTERS: DatabaseFilter[] = [
  {
    id: "status",
    label: "Status",
    icon: Calendar03Icon,
    anyLabel: "Any status",
    options: STATUS,
  },
]

const GROUPS: DatabaseGroup<Thing>[] = [
  {
    id: "status",
    label: "Status",
    icon: Calendar03Icon,
    options: STATUS,
    of: (row) => row.status,
  },
]

/** A view's own test of a row on a list loaded whole: its status chips. */
function thingInView(row: Thing, view: DatabaseView) {
  const status = view.filters.status
  return !status?.length || status.includes(row.status)
}

/** A record sheet as a screen writes one: the shared peek or its full page. */
function ThingRecord({ slot }: { slot: DatabaseRecordSlot<Thing> }) {
  if (slot.adding) {
    return (
      <aside aria-label="New thing">
        <button type="button" onClick={() => slot.onAdded("t3")}>
          Save thing
        </button>
      </aside>
    )
  }
  if (!slot.id) return null
  const name = THINGS.find((thing) => thing.id === slot.id)?.name
  const body = name ? <p>{name} details</p> : <p>This thing was not found.</p>
  if (slot.presentation === "page") {
    return (
      <section aria-label="Thing">
        <button type="button" onClick={slot.onBack}>
          Back
        </button>
        {body}
      </section>
    )
  }
  return (
    <DatabasePeek
      label={`${name ?? "Thing"}, thing page`}
      noun="thing"
      ids={slot.ids}
      currentId={slot.id}
      onSwitch={slot.onSwitch}
      onClose={slot.onClose}
      actions={
        slot.sheetLayout.showMenu ? (
          <SheetLayoutMenu
            layout={slot.sheetLayout.layout}
            onLayoutChange={slot.sheetLayout.setLayout}
          />
        ) : null
      }
    >
      {body}
    </DatabasePeek>
  )
}

type FetchPage = (
  query: ThingQuery,
  offset: number,
  limit: number
) => Promise<DatabasePage<Thing>>

type HarnessProps = {
  start?: ThingSearch
  /** Rows of a list loaded whole; undefined pages them from `fetchPage`. */
  rows?: readonly Thing[]
  fetchPage?: FetchPage
  allowed?: boolean
  canAdd?: boolean
  /** The summary slots, all off unless given. */
  slots?: Pick<
    ComponentProps<typeof DatabaseRegisterPage<Thing, ThingQuery, ThingSearch>>,
    "bandSearch" | "statusTabs" | "figures" | "rowNumbers" | "totals"
  >
}

let shownSearch: ThingSearch = {}

function Harness({
  start = {},
  rows,
  fetchPage,
  allowed = true,
  canAdd = true,
  slots,
}: HarnessProps) {
  const [search, setSearch] = useState<ThingSearch>(start)
  useEffect(() => {
    shownSearch = search
  }, [search])
  const patch = (next: Partial<ThingSearch>) =>
    setSearch((current) => ({ ...current, ...next }))
  return (
    <DatabaseRegisterPage<Thing, ThingQuery, ThingSearch>
      definition={{
        title: "Things",
        icon: Calendar03Icon,
        moreLabel: "More thing actions",
        noun: ["thing", "things"],
        views: { storageKey: VIEWS_KEY, defaults: VIEWS, firstGroup: "status" },
        columns: COLUMNS,
        filters: FILTERS,
        groups: GROUPS,
        rowId: (row) => row.id,
        rowLabel: (row) => row.name,
        face: (row) => ({ title: row.name }),
        search: { label: "Search things", placeholder: "Find a thing" },
        source: fetchPage
          ? {
              kind: "paged",
              pageSize: 2,
              lanePageSize: 2,
              queryOf: (view, text) => ({
                status: view.filters.status?.[0],
                q: text || undefined,
              }),
              queryKey: (query, limit) => ["things", query, limit],
              fetchPage,
              lanes: {
                status: (query, option) => ({ ...query, status: option.value }),
              },
            }
          : {
              kind: "client",
              rows,
              status: {
                isPending: false,
                isError: false,
                error: null,
                isFetching: false,
                refetch: () => undefined,
              },
              match: thingInView,
              searchText: (row) => row.name,
            },
        empty: {
          icon: Calendar03Icon,
          words: ({ searched, view }) => {
            const filtered = searched || Object.keys(view.filters).length > 0
            return filtered
              ? { title: "No matching things", filtered }
              : { title: "No things yet", filtered }
          },
        },
        loadError: { title: "Things could not be loaded" },
      }}
      url={{ search, onChange: patch, onPush: patch }}
      access={{ allowed, action: "view things" }}
      record={{
        key: "thing",
        layoutStorageKey: LAYOUT_KEY,
        fullPage: "in-place",
        render: (slot) => <ThingRecord slot={slot} />,
      }}
      newRecord={{ allowed: canAdd, label: "New thing", saved: "Thing saved." }}
      {...slots}
    />
  )
}

function renderRegister(props: HarnessProps = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const withRows =
    props.fetchPage || props.rows ? props : { ...props, rows: THINGS }
  return render(
    <QueryClientProvider client={queryClient}>
      <SidebarProvider>
        <Harness {...withRows} />
      </SidebarProvider>
    </QueryClientProvider>
  )
}

/** The names of the rows the register shows, in order. */
function shownNames() {
  return screen
    .getAllByRole("button", { name: /^Open (Alpha|Bravo|Charlie)$/ })
    .map((button) => button.getAttribute("aria-label")?.slice(5))
}

function row(name: string) {
  return screen.findByRole("button", { name: `Open ${name}` })
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  resetDatabaseViewsForTests()
  shownSearch = {}
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("DatabaseRegisterPage, a list loaded whole", () => {
  it("shows the first view's rows and another view's through its tab", async () => {
    const user = userEvent.setup()
    renderRegister()
    await row("Alpha")
    expect(shownNames()).toEqual(["Alpha", "Bravo", "Charlie"])

    await user.click(screen.getByRole("button", { name: "Closed things" }))
    await waitFor(() => expect(shownNames()).toEqual(["Bravo"]))
  })

  it("searches into the URL, says when nothing matches and clears", async () => {
    const user = userEvent.setup()
    renderRegister()
    await row("Alpha")
    const search = await openToolbarSearch(user, "Search things")
    await user.type(search, "char")
    await waitFor(() => expect(shownNames()).toEqual(["Charlie"]))
    await waitFor(() => expect(shownSearch.q).toBe("char"))

    await user.clear(search)
    await user.type(search, "zzz")
    expect(await screen.findByText("No matching things")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    await waitFor(() =>
      expect(shownNames()).toEqual(["Alpha", "Bravo", "Charlie"])
    )
    expect(shownSearch.q).toBeUndefined()
  })

  it("opens with the search a link carries", async () => {
    renderRegister({ start: { q: "brav" } })
    await row("Bravo")
    expect(shownNames()).toEqual(["Bravo"])
  })

  it("sorts from the Sort menu and keeps the sort in the view", async () => {
    const user = userEvent.setup()
    renderRegister()
    await row("Alpha")
    await user.click(screen.getByRole("button", { name: "Sort" }))
    await user.click(await screen.findByRole("menuitem", { name: "Amount" }))
    await waitFor(() =>
      expect(shownNames()).toEqual(["Bravo", "Charlie", "Alpha"])
    )
    expect(window.localStorage.getItem(VIEWS_KEY)).toContain('"amount"')
  })

  it("filters from the Filter menu and drops the filters with Clear", async () => {
    const user = userEvent.setup()
    renderRegister()
    await row("Alpha")
    await user.click(screen.getByRole("button", { name: "Filter" }))
    await user.click(await screen.findByRole("menuitem", { name: "Status" }))
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Closed" })
    )
    await waitFor(() => expect(shownNames()).toEqual(["Bravo"]))

    await user.keyboard("{Escape}")
    await user.click(
      await screen.findByRole("button", { name: "Clear filters" })
    )
    await waitFor(() =>
      expect(shownNames()).toEqual(["Alpha", "Bravo", "Charlie"])
    )
  })

  it("shows a filter inside the Filter button, cleared from its menu", async () => {
    const user = userEvent.setup()
    renderRegister()
    await row("Alpha")
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Closed things" }))
    await waitFor(() => expect(shownNames()).toEqual(["Bravo"]))
    const filter = screen.getByRole("button", { name: "Filter" })
    const group = filter.closest("[data-slot=database-bar-group]")
    expect(group).not.toBeNull()
    const pill = within(group as HTMLElement).getByRole("button", {
      name: /Status: Closed/,
    })
    expect(
      within(group as HTMLElement).getByRole("button", {
        name: "Clear filters",
      })
    ).toBeInTheDocument()

    await user.click(pill)
    await user.click(
      await screen.findByRole("menuitem", { name: "Clear filter" })
    )
    await waitFor(() =>
      expect(shownNames()).toEqual(["Alpha", "Bravo", "Charlie"])
    )
    expect(
      screen
        .getByRole("button", { name: "Filter" })
        .closest("[data-slot=database-bar-group]")
    ).toBeNull()
  })

  it("flips the sort from its arrow inside Sort and clears it with Clear", async () => {
    const user = userEvent.setup()
    renderRegister()
    await row("Alpha")
    await user.click(screen.getByRole("button", { name: "Sort" }))
    await user.click(await screen.findByRole("menuitem", { name: "Amount" }))
    await waitFor(() =>
      expect(shownNames()).toEqual(["Bravo", "Charlie", "Alpha"])
    )
    await user.keyboard("{Escape}")

    await user.click(
      screen.getByRole("button", { name: "Sort Amount descending" })
    )
    await waitFor(() =>
      expect(shownNames()).toEqual(["Alpha", "Charlie", "Bravo"])
    )
    await user.click(screen.getByRole("button", { name: "Clear sort" }))
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Clear sort" })).toBeNull()
    )
    expect(shownNames()).toEqual(["Alpha", "Bravo", "Charlie"])
  })

  it("clears the search from the field's ×", async () => {
    const user = userEvent.setup()
    renderRegister()
    await row("Alpha")
    const search = await openToolbarSearch(user, "Search things")
    await user.type(search, "char")
    await waitFor(() => expect(shownNames()).toEqual(["Charlie"]))

    await user.click(screen.getByRole("button", { name: "Clear search" }))
    await waitFor(() =>
      expect(shownNames()).toEqual(["Alpha", "Bravo", "Charlie"])
    )
  })

  it("opens a row in the side peek, moves to the next and closes", async () => {
    const user = userEvent.setup()
    renderRegister()
    await user.click(await row("Alpha"))
    const peek = await screen.findByRole("complementary", {
      name: "Alpha, thing page",
    })
    expect(shownSearch.thing).toBe("t1")
    expect(within(peek).getByText("Alpha details")).toBeInTheDocument()
    expect(
      within(peek).getByRole("button", { name: "Previous thing" })
    ).toBeDisabled()

    await user.click(within(peek).getByRole("button", { name: "Next thing" }))
    const next = await screen.findByRole("complementary", {
      name: "Bravo, thing page",
    })
    expect(shownSearch.thing).toBe("t2")
    // The register stays behind the peek.
    expect(
      screen.getByRole("table", { name: "All things" })
    ).toBeInTheDocument()

    await user.click(within(next).getByRole("button", { name: "Close" }))
    await waitFor(() => expect(shownSearch.thing).toBeUndefined())
  })

  it("moves only through the rows the view shows", async () => {
    const user = userEvent.setup()
    renderRegister()
    await user.click(
      await screen.findByRole("button", { name: "Closed things" })
    )
    await waitFor(() => expect(shownNames()).toEqual(["Bravo"]))
    await user.click(await row("Bravo"))
    const peek = await screen.findByRole("complementary", {
      name: "Bravo, thing page",
    })
    expect(
      within(peek).getByRole("button", { name: "Previous thing" })
    ).toBeDisabled()
    expect(
      within(peek).getByRole("button", { name: "Next thing" })
    ).toBeDisabled()
  })

  it("opens the record a link names, and says so when it is not there", async () => {
    const { unmount } = renderRegister({ start: { thing: "t2" } })
    expect(
      await screen.findByRole("complementary", { name: "Bravo, thing page" })
    ).toBeInTheDocument()
    unmount()

    renderRegister({ start: { thing: "gone" } })
    const peek = await screen.findByRole("complementary", {
      name: "Thing, thing page",
    })
    expect(
      within(peek).getByText("This thing was not found.")
    ).toBeInTheDocument()
  })

  it("opens the record as a full page in place of the register when Full page is chosen", async () => {
    window.localStorage.setItem(LAYOUT_KEY, "page")
    const user = userEvent.setup()
    renderRegister()
    await user.click(await row("Charlie"))
    const page = await screen.findByRole("region", { name: "Thing" })
    expect(within(page).getByText("Charlie details")).toBeInTheDocument()
    expect(screen.queryByRole("complementary")).toBeNull()
    expect(screen.queryByRole("table", { name: "All things" })).toBeNull()
  })

  it("goes back from a full page a link opened to the register", async () => {
    window.localStorage.setItem(LAYOUT_KEY, "page")
    const user = userEvent.setup()
    renderRegister({ start: { thing: "t3" } })
    const page = await screen.findByRole("region", { name: "Thing" })
    await user.click(within(page).getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("table", { name: "All things" })
    ).toBeInTheDocument()
    expect(shownSearch.thing).toBeUndefined()
  })

  it("keeps the Drawer or Full page choice made in the peek", async () => {
    const user = userEvent.setup()
    renderRegister()
    await user.click(await row("Alpha"))
    const peek = await screen.findByRole("complementary", {
      name: "Alpha, thing page",
    })
    await user.click(within(peek).getByRole("button", { name: "Layout" }))
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Full page" })
    )
    expect(
      await screen.findByRole("region", { name: "Thing" })
    ).toBeInTheDocument()
    expect(window.localStorage.getItem(LAYOUT_KEY)).toBe("page")
  })

  it("opens the add form from New and turns it into the saved record", async () => {
    const user = userEvent.setup()
    renderRegister()
    await row("Alpha")
    await user.click(screen.getByRole("button", { name: "New" }))
    const form = await screen.findByRole("complementary", { name: "New thing" })
    await user.click(within(form).getByRole("button", { name: "Save thing" }))
    expect(
      await screen.findByRole("complementary", { name: "Charlie, thing page" })
    ).toBeInTheDocument()
    expect(shownSearch.thing).toBe("t3")
  })

  it("ends New when another record takes its place, also after that one closes", async () => {
    const user = userEvent.setup()
    renderRegister()
    await row("Alpha")
    await user.click(screen.getByRole("button", { name: "New" }))
    await screen.findByRole("complementary", { name: "New thing" })
    await user.click(await row("Alpha"))
    const alpha = await screen.findByRole("complementary", {
      name: "Alpha, thing page",
    })
    await user.click(within(alpha).getByRole("button", { name: "Close" }))
    await waitFor(() => expect(shownSearch.thing).toBeUndefined())
    expect(
      screen.queryByRole("complementary", { name: "New thing" })
    ).toBeNull()

    // New over an open record still opens the form.
    await user.click(await row("Alpha"))
    await screen.findByRole("complementary", { name: "Alpha, thing page" })
    await user.click(screen.getByRole("button", { name: "New" }))
    expect(
      await screen.findByRole("complementary", { name: "New thing" })
    ).toBeInTheDocument()
  })

  it("has no New for someone who may not add", async () => {
    renderRegister({ canAdd: false })
    await row("Alpha")
    expect(screen.queryByRole("button", { name: "New" })).toBeNull()
  })

  it("shows first-use words on an empty list, with no Clear filters", async () => {
    renderRegister({ rows: [] })
    expect(await screen.findByText("No things yet")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull()
  })

  it("shows only the title and what is blocked without access", () => {
    renderRegister({ allowed: false })
    expect(screen.getByText("Things")).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(/view things/)
    expect(screen.queryByRole("button", { name: "Filter" })).toBeNull()
  })

  it("splits a board into a lane per choice", async () => {
    const user = userEvent.setup()
    renderRegister()
    await user.click(await screen.findByRole("button", { name: "By status" }))
    const open = await screen.findByRole("region", { name: /Open/ })
    expect(within(open).getByText("Alpha")).toBeInTheDocument()
    expect(within(open).getByText("Charlie")).toBeInTheDocument()
    expect(within(open).queryByText("Bravo")).toBeNull()
  })
})

describe("DatabaseRegisterPage, pages from the server", () => {
  function server(things: readonly Thing[] = THINGS) {
    return vi.fn<FetchPage>(async (query, offset, limit) => {
      const matching = things.filter(
        (thing) =>
          (!query.status || thing.status === query.status) &&
          (!query.q || thing.name.toLocaleLowerCase().includes(query.q))
      )
      return {
        rows: matching.slice(offset, offset + limit),
        has_more: offset + limit < matching.length,
        total: matching.length,
      }
    })
  }

  it("loads the first page and the next with Load more", async () => {
    const user = userEvent.setup()
    const fetchPage = server()
    renderRegister({ fetchPage })
    await row("Alpha")
    expect(shownNames()).toEqual(["Alpha", "Bravo"])
    expect(fetchPage).toHaveBeenCalledWith({}, 0, 2, expect.anything())
    expect(screen.queryByText("2 of 3")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Load more" }))
    await waitFor(() =>
      expect(shownNames()).toEqual(["Alpha", "Bravo", "Charlie"])
    )
    expect(fetchPage).toHaveBeenLastCalledWith({}, 2, 2, expect.anything())
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull()
  })

  it("caches each page on its own, so a view opened again reads only its first page", async () => {
    const user = userEvent.setup()
    const fetchPage = server()
    renderRegister({ fetchPage })
    await row("Alpha")
    await user.click(screen.getByRole("button", { name: "Load more" }))
    await waitFor(() =>
      expect(shownNames()).toEqual(["Alpha", "Bravo", "Charlie"])
    )
    await user.click(screen.getByRole("button", { name: "Closed things" }))
    await waitFor(() => expect(shownNames()).toEqual(["Bravo"]))
    expect(fetchPage).toHaveBeenCalledTimes(3)

    await user.click(screen.getByRole("button", { name: "All things" }))
    await waitFor(() => expect(shownNames()).toEqual(["Alpha", "Bravo"]))
    // Only the first page is read again (this test cache keeps nothing
    // fresh); the second is not asked for until Load more.
    await waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(4))
    expect(fetchPage.mock.calls.at(-1)?.[1]).toBe(0)
    expect(
      screen.getByRole("button", { name: "Load more" })
    ).toBeInTheDocument()
  })

  it("asks the server for the open view's filters and the settled search", async () => {
    const user = userEvent.setup()
    const fetchPage = server()
    renderRegister({ fetchPage })
    await row("Alpha")
    await user.click(screen.getByRole("button", { name: "Closed things" }))
    await waitFor(() => expect(shownNames()).toEqual(["Bravo"]))
    expect(fetchPage).toHaveBeenLastCalledWith(
      { status: "closed" },
      0,
      2,
      expect.anything()
    )

    await user.click(screen.getByRole("button", { name: "All things" }))
    const search = await openToolbarSearch(user, "Search things")
    await user.type(search, "char")
    await waitFor(() => expect(shownNames()).toEqual(["Charlie"]))
    expect(fetchPage).toHaveBeenLastCalledWith(
      { q: "char" },
      0,
      2,
      expect.anything()
    )
  })

  it("loads each board lane's own pages", async () => {
    const user = userEvent.setup()
    const fetchPage = server()
    renderRegister({ fetchPage })
    await user.click(await screen.findByRole("button", { name: "By status" }))
    const open = await screen.findByRole("region", { name: /Open/ })
    expect(await within(open).findByText("Alpha")).toBeInTheDocument()
    expect(within(open).getByText("Charlie")).toBeInTheDocument()
    const closed = screen.getByRole("region", { name: /Closed/ })
    expect(await within(closed).findByText("Bravo")).toBeInTheDocument()
    expect(fetchPage).toHaveBeenCalledWith(
      { status: "open" },
      0,
      2,
      expect.anything()
    )
    expect(fetchPage).toHaveBeenCalledWith(
      { status: "closed" },
      0,
      2,
      expect.anything()
    )
  })

  it("says when the list could not load and tries again", async () => {
    const user = userEvent.setup()
    const working = server()
    let fail = true
    const fetchPage = vi.fn<FetchPage>(async (query, offset, limit) => {
      if (fail) throw new Error("offline")
      return working(query, offset, limit)
    })
    renderRegister({ fetchPage })
    expect(
      await screen.findByText("Things could not be loaded")
    ).toBeInTheDocument()

    fail = false
    await user.click(screen.getByRole("button", { name: /try again|retry/i }))
    await row("Alpha")
  })
})

describe("DatabaseRegisterPage summary slots", () => {
  it("leaves every slot off by default, so other registers do not change", async () => {
    const user = userEvent.setup()
    const { container } = renderRegister()
    await row("Alpha")
    // The bar keeps its saved view tabs and its own search button.
    expect(
      screen.getByRole("button", { name: "Closed things" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(
      container.querySelector("[data-slot=band-search]")
    ).not.toBeInTheDocument()
    expect(
      container.querySelector("[data-slot=database-figures]")
    ).not.toBeInTheDocument()
    expect(
      container.querySelector("[data-slot=row-number]")
    ).not.toBeInTheDocument()
    expect(
      container.querySelector("[data-slot=row-number-heading]")
    ).not.toBeInTheDocument()
    expect(
      container.querySelector("[data-slot=database-totals]")
    ).not.toBeInTheDocument()
    // The gutter keeps its width.
    expect(container.querySelector("[data-row-gutter]")?.className).toContain(
      "w-14"
    )
    await openToolbarSearch(user, "Search things")
  })

  it("draws the band search, status tabs, figures, row numbers and totals", async () => {
    const user = userEvent.setup()
    const onTab = vi.fn()
    const seen = vi.fn()
    const totals = ({
      rows,
      children,
    }: DatabaseTotalsSourceProps<Thing, ThingQuery>) => {
      seen(rows.length)
      return children({
        label: `${rows.length} things`,
        values: { amount: "570" },
      })
    }
    const { container } = renderRegister({
      slots: {
        bandSearch: true,
        statusTabs: {
          label: "Thing status",
          value: "all",
          onChange: onTab,
          tabs: [
            { value: "all", label: "All", count: 3 },
            { value: "open", label: "Open", count: 1250 },
            { value: "closed", label: "Closed", count: null },
          ],
        },
        figures: (
          <DatabaseFigures
            label="Thing figures"
            figures={[
              {
                id: "owed",
                label: "Owed",
                value: "QAR 10.00",
                note: "2 things",
                series: [1, 3, 2],
              },
            ]}
          />
        ),
        rowNumbers: true,
        totals,
      },
    })
    await row("Alpha")

    // The search is an open field in the title band; the bar has none.
    const field = screen.getByRole("searchbox", { name: "Search things" })
    expect(field.closest("[data-slot=band-search]")).not.toBeNull()
    await user.type(field, "char")
    await waitFor(() => expect(shownNames()).toEqual(["Charlie"]))
    await user.clear(field)
    await waitFor(() => expect(shownNames()).toHaveLength(3))

    // Ctrl F (⌘F on a Mac) reaches the field, but not past an open dialog.
    const pressFind = () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "f",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
    field.blur()
    pressFind()
    expect(field).toHaveFocus()
    field.blur()
    const overlay = document.createElement("div")
    overlay.setAttribute("role", "dialog")
    overlay.setAttribute("data-open", "")
    document.body.append(overlay)
    pressFind()
    expect(field).not.toHaveFocus()
    overlay.remove()

    // Status tabs with counts take the view tabs' place.
    const tabs = screen.getByRole("tablist", { name: "Thing status" })
    expect(within(tabs).getByRole("tab", { name: "All 3" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(within(tabs).getByRole("tab", { name: "Open 1,250" })).toBeVisible()
    // An unknown count shows no number.
    expect(within(tabs).getByRole("tab", { name: "Closed" })).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Closed things" })
    ).not.toBeInTheDocument()
    await user.click(within(tabs).getByRole("tab", { name: "Open 1,250" }))
    expect(onTab).toHaveBeenCalledWith("open")

    // The saved views stay in View settings.
    await user.click(screen.getByRole("button", { name: /^View settings/ }))
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Closed things" })
    )
    await waitFor(() => expect(shownNames()).toEqual(["Bravo"]))

    expect(
      screen.getByRole("region", { name: "Thing figures" })
    ).toHaveTextContent("OwedQAR 10.002 things")

    expect(
      Array.from(container.querySelectorAll("[data-slot=row-number]")).map(
        (cell) => cell.textContent
      )
    ).toEqual(["1"])

    const line = container.querySelector("[data-slot=database-totals]")
    // The totals source gets the open view's rows (Closed things: one).
    expect(line).toHaveTextContent("1 things")
    expect(line?.querySelector("[data-col=amount]")).toHaveTextContent("570")
    expect(seen).toHaveBeenLastCalledWith(1)
  })

  it("keeps the footer's calculations while the totals are unknown", async () => {
    const { container } = renderRegister({
      slots: {
        rowNumbers: true,
        totals: ({ children }) => children(null),
      },
    })
    await row("Alpha")
    expect(
      container.querySelector("[data-slot=database-totals]")
    ).not.toBeInTheDocument()
    expect(
      Array.from(container.querySelectorAll("[data-slot=row-number]")).map(
        (cell) => cell.textContent
      )
    ).toEqual(["1", "2", "3"])
  })
})
