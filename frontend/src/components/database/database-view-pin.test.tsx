import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useEffect, useState } from "react"
import { Calendar03Icon } from "@hugeicons/core-free-icons"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { ApiRequestError } from "@/lib/http"
import { sessionRuntime } from "@/lib/session-runtime"
import type { AuthUser } from "@/lib/types"

import { DatabaseReadCell } from "./database-cells"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseView,
} from "./database-model"
import { DatabaseRegisterPage } from "./database-register-page"
import { resetDatabaseViewsForTests } from "./database-views-store"
import { viewPinHref, viewPinLabel } from "./database-view-pin"

/*
 * Pinning a register's saved view to the sidebar: the `savedView` address
 * key opens a view once and leaves the URL, a view that is gone says so
 * (with Remove pin only for a real pin), a failed read of the views does
 * nothing, and the view menu pins and unpins.
 */

const OWNER: AuthUser = {
  id: "u1",
  username: "owner",
  role: "owner",
  current_business: { business_id: "shop-a", display_name: "Shop A" },
}
const MEMORY_KEY = "kawave.nav-memory:u1:shop-a"
const VIEWS_KEY = "kawave.test.pinned-things.views.v1"

const api = vi.hoisted(() => ({ fetchViewSets: vi.fn(), saveViewSet: vi.fn() }))
const toasts = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  })
  return { toast }
})

vi.mock("@/lib/database-views", async (original) => ({
  ...(await original<typeof import("@/lib/database-views")>()),
  ...api,
}))
vi.mock("@/lib/toast", () => toasts)
vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => OWNER,
  useAuth: () => ({ user: OWNER }),
}))

type Thing = { id: string; name: string; status: string }
type ThingSearch = { q?: string; create?: boolean; savedView?: string }

const THINGS: Thing[] = [
  { id: "t1", name: "Alpha", status: "open" },
  { id: "t2", name: "Bravo", status: "closed" },
]

const COLUMNS: DatabaseColumn<Thing>[] = [
  {
    id: "name",
    label: "Name",
    icon: Calendar03Icon,
    width: 240,
    title: true,
    value: (row) => row.name,
    cell: (row) => <DatabaseReadCell>{row.name}</DatabaseReadCell>,
  },
]

const DEFAULTS: readonly DatabaseView[] = [
  makeView({ id: "all", name: "All", layout: "table" }),
  makeView({ id: "overdue", name: "Overdue", layout: "table" }),
]

let shownSearch: ThingSearch = {}

function Harness({ start }: { start: ThingSearch }) {
  const [search, setSearch] = useState<ThingSearch>(start)
  useEffect(() => {
    shownSearch = search
  }, [search])
  const patch = (next: Partial<ThingSearch>) =>
    setSearch((current) => ({ ...current, ...next }))
  return (
    <DatabaseRegisterPage<Thing, unknown, ThingSearch>
      definition={{
        title: "Things",
        icon: Calendar03Icon,
        moreLabel: "More thing actions",
        noun: ["thing", "things"],
        views: { storageKey: VIEWS_KEY, defaults: DEFAULTS },
        columns: COLUMNS,
        rowId: (row) => row.id,
        rowLabel: (row) => row.name,
        face: (row) => ({ title: row.name }),
        search: { label: "Search things", placeholder: "Find a thing" },
        source: {
          kind: "client",
          rows: THINGS,
          status: {
            isPending: false,
            isError: false,
            error: null,
            isFetching: false,
            refetch: () => undefined,
          },
          match: () => true,
          searchText: (row) => row.name,
        },
        empty: {
          icon: Calendar03Icon,
          words: () => ({ title: "No things yet", filtered: false }),
        },
        loadError: { title: "Things could not be loaded" },
      }}
      url={{ search, onChange: patch }}
    />
  )
}

function renderRegister(start: ThingSearch) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <SidebarProvider>
        <Harness start={start} />
      </SidebarProvider>
    </QueryClientProvider>
  )
}

/** The server's own views for the register: the viewer's saved ones. */
function serverHolds(views: unknown[]) {
  api.fetchViewSets.mockResolvedValue({
    personal: { [VIEWS_KEY]: { views, version: 1 } },
    shared: {},
    can_share: false,
  })
}

const SAVED = [
  { id: "all", name: "All", layout: "table" },
  { id: "late", name: "Late", layout: "table" },
]

/** Where jsdom's address bar is, which a register outside a router uses. */
const HERE = window.location.pathname

function pinMemory(pinned: unknown[]) {
  window.localStorage.setItem(
    MEMORY_KEY,
    JSON.stringify({ pinned, recent: [] })
  )
}

function storedPins() {
  return (
    JSON.parse(window.localStorage.getItem(MEMORY_KEY) ?? "{}") as {
      pinned?: { href: string; label: string; kind: string }[]
    }
  ).pinned
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  resetDatabaseViewsForTests()
  api.fetchViewSets.mockReset()
  api.saveViewSet.mockReset()
  api.saveViewSet.mockResolvedValue({ version: 2 })
  toasts.toast.mockClear()
  toasts.toast.success.mockClear()
  toasts.toast.warning.mockClear()
  shownSearch = {}
  act(() => sessionRuntime.adopt(OWNER, true))
})

afterEach(() => {
  act(() => sessionRuntime.adopt(null, true))
})

describe("a pinned view's address", () => {
  it("builds the address and the plain name", () => {
    expect(viewPinHref("/invoices", "overdue")).toBe(
      "/invoices?savedView=overdue"
    )
    expect(viewPinHref("/money", "a b", { view: "expenses" })).toBe(
      "/money?view=expenses&savedView=a+b"
    )
    expect(viewPinHref("/purchase-orders", "x", { planning: true })).toBe(
      "/purchase-orders?planning=true&savedView=x"
    )
    expect(viewPinLabel("Overdue", "Invoices")).toBe("Overdue invoices")
    expect(viewPinLabel("All", "Invoices")).toBe("Invoices")
    expect(viewPinLabel("All invoices", "Invoices")).toBe("All invoices")
    expect(viewPinLabel("Returns", "Returns")).toBe("Returns")
  })
})

describe("opening a pinned view", () => {
  it("waits for the person's views, opens the view once and leaves the address", async () => {
    let arrive: (sets: unknown) => void = () => undefined
    api.fetchViewSets.mockReturnValue(
      new Promise((resolve) => {
        arrive = resolve
      })
    )
    renderRegister({ savedView: "late" })
    // Until the views arrive the page's defaults show: nothing is decided.
    await screen.findByText("Alpha")
    expect(shownSearch.savedView).toBe("late")
    expect(toasts.toast).not.toHaveBeenCalled()

    await act(async () => {
      arrive({
        personal: { [VIEWS_KEY]: { views: SAVED, version: 1 } },
        shared: {},
        can_share: false,
      })
    })
    await waitFor(() => expect(shownSearch.savedView).toBeUndefined())
    expect(screen.getByRole("button", { name: "Late" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    expect(toasts.toast).not.toHaveBeenCalled()
  })

  it("says a deleted view is gone, keeps the default view and offers Remove pin only for a real pin", async () => {
    serverHolds(SAVED)
    const href = `${HERE}?savedView=gone`
    pinMemory([{ href, label: "Gone things", kind: "view" }])
    renderRegister({ savedView: "gone" })
    await waitFor(() => expect(shownSearch.savedView).toBeUndefined())
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    expect(toasts.toast).toHaveBeenCalledTimes(1)
    const [message, options] = toasts.toast.mock.calls[0] as [
      string,
      { action?: { label: string; onClick: () => void } },
    ]
    expect(message).toBe("That view no longer exists")
    expect(options.action?.label).toBe("Remove pin")
    act(() => options.action?.onClick())
    expect(storedPins()).toEqual([])
    // Undo comes back through the shared toast.
    expect(toasts.toast).toHaveBeenCalledTimes(2)
  })

  it("only says it is gone when nothing is pinned", async () => {
    serverHolds(SAVED)
    renderRegister({ savedView: "gone" })
    await waitFor(() => expect(shownSearch.savedView).toBeUndefined())
    expect(toasts.toast).toHaveBeenCalledTimes(1)
    const [message, options] = toasts.toast.mock.calls[0] as [
      string,
      { action?: unknown },
    ]
    expect(message).toBe("That view no longer exists")
    expect(options.action).toBeUndefined()
  })

  it("does nothing, and offers nothing, when the views could not be read", async () => {
    api.fetchViewSets.mockRejectedValue(
      new ApiRequestError("Not allowed.", 403, "forbidden")
    )
    pinMemory([
      { href: `${HERE}?savedView=late`, label: "Late things", kind: "view" },
    ])
    renderRegister({ savedView: "late" })
    await screen.findByText("Alpha")
    await waitFor(() => expect(api.fetchViewSets).toHaveBeenCalled())
    await act(async () => {})
    expect(shownSearch.savedView).toBe("late")
    expect(toasts.toast).not.toHaveBeenCalled()
    expect(storedPins()).toHaveLength(1)
  })

  it("opens the same pin again after it left the address", async () => {
    serverHolds(SAVED)
    const user = userEvent.setup()
    const view = renderRegister({ savedView: "late" })
    await waitFor(() => expect(shownSearch.savedView).toBeUndefined())
    await user.click(screen.getByRole("button", { name: "All" }))
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    view.unmount()
    renderRegister({ savedView: "late" })
    await waitFor(() => expect(shownSearch.savedView).toBeUndefined())
    expect(screen.getByRole("button", { name: "Late" })).toHaveAttribute(
      "aria-current",
      "page"
    )
  })
})

describe("the view menu's Pin to sidebar", () => {
  it("pins the open view under its plain name, then unpins it with Undo", async () => {
    serverHolds(SAVED)
    const user = userEvent.setup()
    renderRegister({})
    await user.click(await screen.findByRole("button", { name: "All" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Pin to sidebar" })
    )
    expect(storedPins()).toEqual([
      { href: `${HERE}?savedView=all`, label: "Things", kind: "view" },
    ])
    expect(toasts.toast.success).toHaveBeenCalledWith(
      "Things pinned.",
      expect.anything()
    )

    await user.click(screen.getByRole("button", { name: "All" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Unpin from sidebar" })
    )
    expect(storedPins()).toEqual([])
    const unpinned = toasts.toast.mock.calls.at(-1) as [
      string,
      { action?: { label: string } },
    ]
    expect(unpinned[0]).toBe("Things unpinned.")
    expect(unpinned[1].action?.label).toBe("Undo")
  })

  it("says so when Pinned is full", async () => {
    serverHolds(SAVED)
    pinMemory(
      Array.from({ length: 12 }, (_, index) => ({
        href: `/customers?customer=c${index}`,
        label: `Customer ${index}`,
        kind: "customer",
      }))
    )
    const user = userEvent.setup()
    renderRegister({})
    await user.click(await screen.findByRole("button", { name: "All" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Pin to sidebar" })
    )
    expect(toasts.toast.warning).toHaveBeenCalled()
    expect(storedPins()).toHaveLength(12)
  })
})
