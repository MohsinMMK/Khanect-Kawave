import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Calendar03Icon } from "@hugeicons/core-free-icons"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { OPEN_ACCESS, type CustomProperty } from "@/lib/custom-properties"

import { DatabaseReadCell } from "./database-cells"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseView,
} from "./database-model"
import { DatabaseRegisterPage } from "./database-register-page"
import { servedColumnsByView } from "./database-served-columns"
import { resetDatabaseViewsForTests } from "./database-views-store"
import type { DatabasePage } from "./use-database-pages"

/*
 * A definition that names `customProperties` gets the shop's own columns,
 * New property and each view's served columns from the shared page, with
 * no hook or cache of its own.
 */

const api = vi.hoisted(() => ({ fetchCustomProperties: vi.fn() }))
vi.mock("@/lib/custom-properties", async (original) => ({
  ...(await original<typeof import("@/lib/custom-properties")>()),
  ...api,
}))

const signedIn = vi.hoisted(() => ({
  user: { id: "u1", username: "owner", role: "owner" },
}))
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  useOptionalAuthUser: () => null,
  useAuth: () => ({ user: signedIn.user, isLoading: false, isError: false }),
}))

type Thing = { id: string; name: string }
type ThingQuery = { served: string[]; q?: string }

const TIER: CustomProperty = {
  id: "p1",
  record_kind: "customer",
  name: "Tier",
  property_type: "text",
  options: [],
  target_kind: null,
  position: 0,
  version: 1,
  access: OPEN_ACCESS,
  created_at: "2026-11-14T00:00:00Z",
  updated_at: "2026-11-14T00:00:00Z",
}

const NAME: DatabaseColumn<Thing> = {
  id: "name",
  label: "Name",
  icon: Calendar03Icon,
  width: 240,
  title: true,
  value: (row) => row.name,
  cell: (row) => <DatabaseReadCell>{row.name}</DatabaseReadCell>,
}
const COLUMNS = [NAME]

const VIEWS: readonly DatabaseView[] = [
  makeView({ id: "all", name: "All things", layout: "table" }),
  makeView({
    id: "tiered",
    name: "Tiered things",
    layout: "table",
    rules: [{ id: "r1", column: "custom-p1", op: "not_empty" }],
  }),
]

const fetchPage = vi.fn(
  async (
    _query: ThingQuery,
    _offset: number,
    _limit: number,
    _signal?: AbortSignal
  ): Promise<DatabasePage<Thing>> => ({
    rows: [{ id: "t1", name: "Alpha" }],
    has_more: false,
  })
)

function Register({ canWrite }: { canWrite: boolean }) {
  return (
    <DatabaseRegisterPage<Thing, ThingQuery, { q?: string }>
      definition={{
        title: "Things",
        icon: Calendar03Icon,
        moreLabel: "More thing actions",
        noun: ["thing", "things"],
        views: { storageKey: "kawave.test.props.views.v1", defaults: VIEWS },
        columns: COLUMNS,
        customProperties: { kind: "customer", canWrite },
        rowId: (row) => row.id,
        rowLabel: (row) => row.name,
        face: (row) => ({ title: row.name }),
        search: { label: "Search things", placeholder: "Find a thing" },
        source: (columnsOf) => ({
          kind: "paged",
          queryOf: (view, text) => ({
            served: columnsOf(view)
              .filter((column) => column.serverFilter)
              .map((column) => column.id),
            q: text || undefined,
          }),
          queryKey: (query, limit) => ["props-things", query, limit],
          fetchPage,
        }),
        empty: {
          icon: Calendar03Icon,
          words: () => ({ title: "No things yet", filtered: false }),
        },
        loadError: { title: "Things could not be loaded" },
      }}
    />
  )
}

function show(canWrite = true) {
  api.fetchCustomProperties.mockResolvedValue({
    properties: [TIER],
    values: { t1: { p1: "Gold" } },
    records: {},
    back_links: [],
    system_links: [],
    stamps: {},
    labels: {},
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <SidebarProvider>
        <Register canWrite={canWrite} />
      </SidebarProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  resetDatabaseViewsForTests()
  api.fetchCustomProperties.mockReset()
  fetchPage.mockClear()
})

afterEach(cleanup)

describe("DatabaseRegisterPage with customProperties", () => {
  it("adds the shop's columns and New property without page code", async () => {
    const user = userEvent.setup()
    show()
    expect(await screen.findByDisplayValue("Gold")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Add a property" }))
    expect(
      await screen.findByRole("menuitem", { name: "New property" })
    ).toBeInTheDocument()
  })

  it("reads only the values of the rows it loaded", async () => {
    show()
    await screen.findByDisplayValue("Gold")
    // The properties alone while the rows load, then the loaded rows'.
    expect(api.fetchCustomProperties).toHaveBeenCalledWith("customer", [])
    await waitFor(() =>
      expect(api.fetchCustomProperties).toHaveBeenCalledWith("customer", ["t1"])
    )
    expect(
      api.fetchCustomProperties.mock.calls.every(([, ids]) =>
        Array.isArray(ids)
      )
    ).toBe(true)
  })

  it("offers no New property to someone who cannot change the records", async () => {
    show(false)
    expect(await screen.findByText("Gold")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Add a property" })
    ).not.toBeInTheDocument()
  })

  it("hands the query each view's served columns", async () => {
    const user = userEvent.setup()
    show()
    await screen.findByDisplayValue("Gold")
    const served = () =>
      fetchPage.mock.calls.map(([query]) => (query as ThingQuery).served)
    expect(served()).toContainEqual([])
    expect(served()).not.toContainEqual(["custom-p1"])

    await user.click(screen.getByRole("button", { name: "Tiered things" }))
    await waitFor(() => expect(served()).toContainEqual(["custom-p1"]))
  })
})

describe("servedColumnsByView", () => {
  it("keeps one array per set of served columns", () => {
    const tier: DatabaseColumn<Thing> = {
      ...NAME,
      id: "custom-p1",
      label: "Tier",
      title: false,
      propertyType: "text",
    }
    const columnsOf = servedColumnsByView([NAME, tier])
    const all = columnsOf(VIEWS[0])
    const tiered = columnsOf(VIEWS[1])
    expect(columnsOf({ ...VIEWS[0] })).toBe(all)
    expect(columnsOf({ ...VIEWS[1] })).toBe(tiered)
    expect(tiered).not.toBe(all)
    expect(
      tiered.find((column) => column.id === "custom-p1")?.serverFilter
    ).toBe(true)
  })
})
