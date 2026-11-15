import { SidebarProvider } from "@/components/ui/sidebar"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser, LotRegisterRow } from "@/lib/types"
import type { LotSearch } from "./inventory-search"
import { LotsWorkspace } from "./lots-workspace"

const authState = vi.hoisted(() => ({
  user: { id: "u1", username: "owner", role: "owner" } as {
    id: string
    username: string
    role: string
    capabilities?: string[]
  },
}))
vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({ user: authState.user as AuthUser }),
}))

const toasts = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
)
vi.mock("@/lib/toast", () => ({ toast: toasts }))

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status })

const VARIANTS = [
  { id: "v-1", name: "Cable", sku: "CABLE", tracking_mode: "quantity" },
  { id: "v-2", name: "Phone", sku: "PHONE-9", tracking_mode: "serialized" },
]

function lot(overrides: Partial<LotRegisterRow> = {}): LotRegisterRow {
  return {
    id: "lot-1",
    variant_id: "v-1",
    product_name: "Cable",
    variant_name: "1m",
    sku: "CABLE",
    supplier_id: "supplier-1",
    supplier_name: "Gulf Supply",
    supplier_lot_code: "LOT-A",
    expiry_date: "2026-11-01",
    created_at: "2026-10-01T09:00:00Z",
    quantity: "12",
    status: "expiring",
    alert_window_days: 30,
    locations: [
      {
        location_id: "loc-1",
        location_code: "SHOP",
        location_name: "Shop",
        in_transit: false,
        quantity: "10",
      },
      {
        location_id: "loc_transit",
        location_code: null,
        location_name: null,
        in_transit: true,
        quantity: "2",
      },
    ],
    ...overrides,
  }
}

type Request = { url: string; method: string; body?: unknown }

function installFetch(
  rows: LotRegisterRow[] = [lot()],
  { listed = true }: { listed?: boolean } = {}
) {
  const requests: Request[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined
      requests.push({ url, method, body })
      if (url.startsWith("/api/inventory/lots")) {
        const id = new URL(url, "http://test").searchParams.get("id")
        const page = id
          ? rows.filter((row) => row.id === id)
          : listed
            ? rows
            : []
        return json({ rows: page, has_more: false, total: page.length })
      }
      if (url.endsWith("/api/variants")) return json(VARIANTS)
      if (url.endsWith("/api/inventory/locations"))
        return json([
          { id: "loc-1", code: "SHOP", name: "Shop" },
          { id: "loc_transit", code: null, name: "In transit" },
        ])
      if (url.endsWith("/api/parties"))
        return json([
          { id: "supplier-1", display_name: "Gulf Supply", is_supplier: true },
          { id: "customer-1", display_name: "Walk-in", is_supplier: false },
        ])
      if (url.endsWith("/api/variants/v-1/lot-settings")) {
        if (method === "PUT") return json({ ...body, variant_id: "v-1" })
        return json({
          variant_id: "v-1",
          lot_tracking: true,
          expiry_tracking: true,
          alert_window_days: 30,
        })
      }
      if (url.endsWith("/lot-attribution")) return json({ lot_id: "lot-9" })
      if (url.endsWith("/api/variants/v-1/lot-balances"))
        return json([
          {
            lot_id: null,
            supplier_id: null,
            supplier_lot_code: null,
            expiry_date: null,
            location_id: "loc-1",
            in_transit: false,
            quantity: "3",
            sellable: false,
            quarantined: true,
            expired: false,
          },
        ])
      return json([])
    })
  )
  return requests
}

function registerUrls(requests: Request[]) {
  return requests
    .filter((request) => request.url.startsWith("/api/inventory/lots"))
    .map((request) => new URL(request.url, "http://test"))
}

function renderLots(initial: LotSearch = {}) {
  let search = initial
  let view: ReturnType<typeof render> | undefined
  const onSearchChange = vi.fn((patch: Partial<LotSearch>) => {
    search = { ...search, ...patch }
    queueMicrotask(() => view?.rerender(tree()))
  })
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <SidebarProvider>
        <LotsWorkspace search={search} onSearchChange={onSearchChange} />
      </SidebarProvider>
    </QueryClientProvider>
  )
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  view = render(tree())
  return { onSearchChange, current: () => search }
}

async function pick(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  option: string
) {
  const select = await screen.findByRole("combobox", { name })
  await waitFor(() => expect(select).toBeEnabled())
  await user.click(select)
  await user.click(await screen.findByRole("option", { name: option }))
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  authState.user = { id: "u1", username: "owner", role: "owner" }
  toasts.mockClear()
  toasts.success.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const rowName = "Open LOT-A, Cable · 1m"
const peekName = "LOT-A, batch page"

describe("Batches & expiry register", () => {
  it("lists every batch soonest expiry first and opens the batch in the side peek with its properties and stock per location", async () => {
    const requests = installFetch()
    renderLots()

    expect(
      await screen.findByRole("button", { name: rowName })
    ).toBeInTheDocument()
    // The register is the shared database: its views as tabs, the open
    // view as a table.
    const table = screen.getByRole("table", { name: "All batches" })
    expect(within(table).getByText("Cable · 1m")).toBeInTheDocument()
    expect(within(table).getByText("Expiring soon")).toBeInTheDocument()
    expect(within(table).getByText("2 locations")).toBeInTheDocument()
    // Every cell only shows: stock moves through postings.
    expect(
      within(table).getByRole("textbox", { name: "Batch number" })
    ).toHaveAttribute("readonly")
    const [first] = registerUrls(requests)
    expect(first?.pathname).toBe("/api/inventory/lots")
    expect(first?.searchParams.get("sort")).toBe("expiry_asc")
    expect(first?.searchParams.get("offset")).toBe("0")
    expect(first?.searchParams.get("limit")).toBe("50")
    // All leaves out used-up batches; no status is fixed.
    expect(first?.searchParams.has("status")).toBe(false)
    expect(first?.searchParams.get("in_stock")).toBe("true")

    cleanup()
    installFetch()
    const user = userEvent.setup()
    const { current } = renderLots()

    await user.click(await screen.findByRole("button", { name: rowName }))
    expect(current().batch).toBe("lot-1")
    const sheet = await screen.findByRole("complementary", { name: peekName })
    const properties = within(sheet).getByRole("list", {
      name: "Batch properties",
    })
    expect(within(properties).getByText("Gulf Supply")).toBeInTheDocument()
    expect(within(properties).getByText("1 Nov 2026")).toBeInTheDocument()
    expect(within(sheet).getByText("Stock by location")).toBeInTheDocument()
    expect(within(sheet).getByText("In transit")).toBeInTheDocument()
    expect(within(sheet).getByText("On its way")).toBeInTheDocument()
    // Stock of the item outside any batch, on hold until assigned.
    const unbatched = await within(sheet).findByRole("region", {
      name: "Not in a batch",
    })
    expect(within(unbatched).getByText("Shop")).toBeInTheDocument()
    expect(within(unbatched).getByText("On hold")).toBeInTheDocument()

    // The batch's More menu opens Assign old stock on this item.
    await user.click(
      within(sheet).getByRole("button", { name: "More for batch LOT-A" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Assign old stock" })
    )
    expect(current().batch).toBeUndefined()
    const assign = await screen.findByRole("dialog", {
      name: /assign old stock/i,
    })
    expect(
      within(assign).getByRole("combobox", { name: "Item" })
    ).toHaveTextContent("Cable · CABLE")
  })

  it("asks the server for the open view's status, the search and an old link's location", async () => {
    const requests = installFetch()
    const user = userEvent.setup()
    const { onSearchChange } = renderLots({
      view: "expired",
      q: "cable",
      location: "loc-1",
    })

    // An old link opens the matching view once and leaves the URL.
    await waitFor(() =>
      expect(onSearchChange).toHaveBeenCalledWith(
        expect.objectContaining({ view: undefined, location: undefined })
      )
    )
    await waitFor(() =>
      expect(registerUrls(requests).at(-1)?.searchParams.get("status")).toBe(
        "expired"
      )
    )
    await screen.findByRole("button", { name: rowName })
    const last = registerUrls(requests).at(-1)
    expect(last?.searchParams.has("in_stock")).toBe(false)
    expect(last?.searchParams.get("search")).toBe("cable")
    expect(last?.searchParams.get("location_id")).toBe("loc-1")

    // A saved view asks for its own status.
    await user.click(screen.getByRole("button", { name: "Expiring soon" }))
    await waitFor(() =>
      expect(registerUrls(requests).at(-1)?.searchParams.get("status")).toBe(
        "expiring"
      )
    )
  })

  it("opens a batch as a full page in place of the register when the viewer chose Full page", async () => {
    installFetch()
    window.localStorage.setItem("kawave.lots.sheet-layout", "page")
    try {
      const user = userEvent.setup()
      const { current } = renderLots()
      await user.click(await screen.findByRole("button", { name: rowName }))
      expect(current().batch).toBe("lot-1")
      const page = await screen.findByRole("region", { name: "Batch" })
      expect(screen.queryByRole("dialog")).toBeNull()
      expect(screen.queryByRole("table", { name: "All batches" })).toBeNull()
      expect(
        within(page).getByRole("heading", { name: "LOT-A" })
      ).toBeInTheDocument()
      expect(within(page).getByText("Gulf Supply")).toBeInTheDocument()
      // Stock sits in the right column's one section.
      expect(screen.getByRole("tab", { name: "Stock" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
      expect(screen.getByText("Stock by location")).toBeInTheDocument()
    } finally {
      window.localStorage.removeItem("kawave.lots.sheet-layout")
    }
  })

  it("says a linked batch could not be found", async () => {
    installFetch([], { listed: false })
    renderLots({ batch: "lot-gone" })

    const sheet = await screen.findByRole("complementary", {
      name: "Batch, batch page",
    })
    expect(
      await within(sheet).findByText(
        "This batch could not be found. It may have been removed."
      )
    ).toBeInTheDocument()
  })

  it("fetches a linked batch that is not on the loaded page and asks for an owner or accountant", async () => {
    const requests = installFetch(
      [lot({ id: "lot-7", supplier_lot_code: "LOT-Z" })],
      { listed: false }
    )
    renderLots({ batch: "lot-7" })

    const sheet = await screen.findByRole("complementary", {
      name: "LOT-Z, batch page",
    })
    expect(
      await within(sheet).findByRole("textbox", { name: "Batch number" })
    ).toHaveValue("LOT-Z")
    const linked = registerUrls(requests).find((url) =>
      url.searchParams.has("id")
    )
    expect(linked?.searchParams.get("id")).toBe("lot-7")
    expect(linked?.searchParams.get("limit")).toBe("1")

    cleanup()
    authState.user = { id: "u2", username: "cashier", role: "cashier" }
    const cashierRequests = installFetch()
    renderLots()

    expect(await screen.findByText("Not permitted")).toBeInTheDocument()
    expect(registerUrls(cashierRequests)).toEqual([])
  })
})

describe("Batches & expiry item tasks", () => {
  it("hides batch settings and assigning old stock without stock permission", async () => {
    authState.user = {
      id: "u3",
      username: "accountant",
      role: "accountant",
      capabilities: [],
    }
    installFetch()
    const user = userEvent.setup()
    renderLots()

    await user.click(
      await screen.findByRole("button", { name: "More batch actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: /download/i })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Batch settings" })
    ).toBeNull()
    expect(
      screen.queryByRole("menuitem", { name: "Assign old stock to a batch" })
    ).toBeNull()
    await user.keyboard("{Escape}")

    await user.click(await screen.findByRole("button", { name: rowName }))
    const sheet = await screen.findByRole("complementary", { name: peekName })
    expect(within(sheet).getByText("Stock by location")).toBeInTheDocument()
    // The peek's menu may offer the layout, but never the batch tasks.
    const more = within(sheet).queryByRole("button", {
      name: "More for batch LOT-A",
    })
    if (more) {
      await user.click(more)
      expect(
        screen.queryByRole("menuitem", { name: "Assign old stock" })
      ).toBeNull()
    }
  })

  it("saves batch settings from the loaded values, keeping expiry tracking", async () => {
    const requests = installFetch()
    const user = userEvent.setup()
    renderLots()

    await user.click(
      await screen.findByRole("button", { name: "More batch actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Batch settings" })
    )
    await pick(user, "Item", "Cable · CABLE")
    // Only quantity items carry batches.
    expect(screen.queryByRole("option", { name: "Phone · PHONE-9" })).toBeNull()
    const expiry = await screen.findByRole("switch", {
      name: "Expiry tracking",
    })
    await waitFor(() => expect(expiry).toBeChecked())
    const window = screen.getByLabelText("Alert window (days)")
    await user.clear(window)
    await user.type(window, "45")
    await user.click(screen.getByRole("button", { name: "Save settings" }))

    await waitFor(() =>
      expect(requests.filter((request) => request.method === "PUT")).toEqual([
        {
          url: "/api/variants/v-1/lot-settings",
          method: "PUT",
          body: {
            lot_tracking: true,
            expiry_tracking: true,
            alert_window_days: 45,
          },
        },
      ])
    )
    expect(toasts.success).toHaveBeenCalledWith("Batch settings saved.")
  })

  it("assigns old stock to a batch after checking the fields", async () => {
    const requests = installFetch()
    const user = userEvent.setup()
    renderLots()

    await user.click(
      await screen.findByRole("button", { name: "More batch actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", {
        name: "Assign old stock to a batch",
      })
    )
    const sheet = await screen.findByRole("dialog")
    await user.click(
      within(sheet).getByRole("button", { name: "Assign to batch" })
    )
    expect(within(sheet).getByText("Choose the item.")).toBeInTheDocument()
    expect(within(sheet).getByText("Enter the reason.")).toBeInTheDocument()
    expect(requests.some((request) => request.method === "POST")).toBe(false)

    await pick(user, "Item", "Cable · CABLE")
    await pick(user, "Location", "Shop")
    await pick(user, "Supplier", "Gulf Supply")
    await user.type(within(sheet).getByLabelText("Batch number"), "REAL-LOT")
    await user.type(within(sheet).getByLabelText("Quantity"), "1.2500")
    await user.type(
      within(sheet).getByLabelText("Reason"),
      "Counted supplier stock"
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Assign to batch" })
    )

    await waitFor(() =>
      expect(requests.filter((request) => request.method === "POST")).toEqual([
        {
          url: "/api/variants/v-1/lot-attribution",
          method: "POST",
          body: {
            idempotency_key: expect.any(String),
            location_id: "loc-1",
            supplier_id: "supplier-1",
            supplier_lot_code: "REAL-LOT",
            expiry_date: null,
            quantity: "1.2500",
            reason: "Counted supplier stock",
          },
        },
      ])
    )
    expect(toasts.success).toHaveBeenCalledWith("Stock assigned to the batch.")
  })

  it("says an unconfirmed assignment may have saved and retries with the same key", async () => {
    const requests = installFetch()
    const base = vi.mocked(fetch).getMockImplementation()!
    let failures = 1
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : ""
      if (url.endsWith("/lot-attribution") && failures > 0) {
        failures -= 1
        requests.push({
          url,
          method: "POST",
          body:
            typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        })
        return json(
          { error: { code: "unavailable", message: "Service unavailable." } },
          503
        )
      }
      return base(input, init)
    })
    const user = userEvent.setup()
    renderLots()

    await user.click(
      await screen.findByRole("button", { name: "More batch actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", {
        name: "Assign old stock to a batch",
      })
    )
    const sheet = await screen.findByRole("dialog")
    await pick(user, "Item", "Cable · CABLE")
    await pick(user, "Location", "Shop")
    await pick(user, "Supplier", "Gulf Supply")
    await user.type(within(sheet).getByLabelText("Batch number"), "REAL-LOT")
    await user.type(within(sheet).getByLabelText("Quantity"), "1")
    await user.type(within(sheet).getByLabelText("Reason"), "Counted")
    await user.click(
      within(sheet).getByRole("button", { name: "Assign to batch" })
    )

    expect(
      await within(sheet).findByText(
        "We couldn't confirm the stock was assigned"
      )
    ).toBeInTheDocument()
    expect(within(sheet).queryByText("Not saved")).not.toBeInTheDocument()

    await user.click(
      within(sheet).getByRole("button", { name: "Assign to batch" })
    )
    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith(
        "Stock assigned to the batch."
      )
    )
    const posts = requests.filter((request) => request.method === "POST")
    expect(posts).toHaveLength(2)
    const [first, second] = posts.map(
      (request) => (request.body as { idempotency_key: string }).idempotency_key
    )
    expect(second).toBe(first)
  })
})
