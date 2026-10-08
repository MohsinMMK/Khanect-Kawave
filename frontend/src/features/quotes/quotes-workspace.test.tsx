import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type {
  AuthUser,
  SalesWorkItem,
  SalesWorkSummary,
  Variant,
} from "@/lib/types"
import { SalesPlanningWorkspace } from "./quotes-workspace"

const authMock = vi.hoisted(() => ({
  user: { id: "owner-1", username: "owner", role: "owner" } as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: authMock.user, isLoading: false, isError: false }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

afterEach(() => {
  authMock.user = { id: "owner-1", username: "owner", role: "owner" }
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function page(items: unknown[], nextCursor: string | null = null) {
  return json({ items, next_cursor: nextCursor })
}

function deferredResponse() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

function plannedSale(): SalesWorkItem {
  return {
    id: "work-1",
    work_number: "QT-000001",
    kind: "quotation",
    status: "issued",
    version: 2,
    party_id: "customer-1",
    party_name: "Maya Stores",
    memo: "September quote",
    warranty_policy_id: null,
    total: "24.00",
    non_reserving: true,
    has_price_changes: true,
    has_availability_changes: false,
    revalidation_token: "token-current",
    refresh_revalidation_token: "token-refresh",
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-20T10:05:00Z",
    issued_at: "2026-09-20T10:05:00Z",
    accepted_at: null,
    cancelled_at: null,
    fulfillments: [],
    lines: [
      {
        id: "line-1",
        line_no: 1,
        kind: "accessory",
        device_id: null,
        variant_id: "variant-1",
        service_id: null,
        product_name: "Cable",
        item_name: "USB-C Cable",
        sku: "CABLE-1",
        base_unit_symbol: "pc",
        quantity: "2.0000",
        unit_price: "10.00",
        line_amount: "20.00",
        fulfilled_quantity: "0.0000",
        remaining_quantity: "2.0000",
        current_unit_price: "12.00",
        price_changed: true,
        available: true,
        availability_reason: null,
      },
    ],
  }
}

function renderWorkspace() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const planningRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/sales-planning",
    component: SalesPlanningWorkspace,
  })
  const documentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/documents/$documentId",
    component: () => <p>Invoice</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([planningRoute, documentRoute]),
    history: createMemoryHistory({ initialEntries: ["/sales-planning"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("SalesPlanningWorkspace", () => {
  it.each(["missing", "inactive"] as const)(
    "blocks a quantity item with a %s base unit and refreshes choices without losing its draft",
    async (prerequisite) => {
      let configured = false
      const writes: string[] = []
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string, init?: RequestInit) => {
          if (input.endsWith("/api/variants")) {
            const variant: Variant = {
              id: "variant-legacy",
              product_id: "product-legacy",
              trim_id: null,
              trim_name: null,
              sku: "LEGACY-CABLE",
              barcode: null,
              name: "Legacy cable",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              base_unit_id:
                configured || prerequisite === "inactive" ? "unit-each" : null,
              base_selling_price: "15.00",
              is_active: true,
            }
            return json([variant])
          }
          if (input.endsWith("/api/catalog/base-units"))
            return json([
              {
                id: "unit-each",
                name: "Each",
                symbol: "ea",
                is_active: configured,
              },
            ])
          if (input.includes("/api/sales-work/page")) return page([])
          if (input.endsWith("/api/sales-work") && init?.method === "POST") {
            if (typeof init.body === "string") writes.push(init.body)
            return json({
              ...plannedSale(),
              kind: "held_cart",
              status: "draft",
            })
          }
          return json([])
        })
      )
      const user = userEvent.setup()
      renderWorkspace()
      await user.click(
        await screen.findByRole("button", { name: "New planned sale" })
      )
      await user.click(screen.getByRole("combobox", { name: "Item" }))
      await user.click(
        await screen.findByRole("option", {
          name: "Legacy cable · LEGACY-CABLE",
        })
      )
      const quantity = screen.getByRole("textbox", { name: "Quantity" })
      await user.clear(quantity)
      await user.type(quantity, "3")
      expect(
        await screen.findByText(/This item needs an active base unit/)
      ).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled()
      expect(writes).toHaveLength(0)

      configured = true
      await user.click(
        screen.getByRole("button", { name: "Refresh catalog choices" })
      )
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled()
      )
      expect(
        screen.queryByText(/This item needs an active base unit/)
      ).toBeNull()
      expect(quantity).toHaveValue("3")
      expect(screen.getByRole("textbox", { name: "Unit price" })).toHaveValue(
        "15.00"
      )
      await user.click(screen.getByRole("button", { name: "Save draft" }))
      await waitFor(() => expect(writes).toHaveLength(1))
      expect(JSON.parse(writes[0]).lines[0]).toMatchObject({
        variant_id: "variant-legacy",
        quantity: "3",
        unit_price: "15.00",
      })
    }
  )

  it("finds an older plan by server search and loads the next page", async () => {
    const newer: SalesWorkSummary = {
      id: "newer",
      work_number: "QT-000250",
      kind: "quotation",
      status: "issued",
      version: 1,
      party_id: null,
      party_name: null,
      total: "0.00",
      line_count: 0,
      updated_at: "2026-09-29T10:00:00Z",
    }
    const older: SalesWorkSummary = {
      ...newer,
      id: "older",
      work_number: "QT-000001",
      updated_at: "2026-09-01T10:00:00Z",
    }
    const requests: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.includes("/api/sales-work/page")) {
          requests.push(url)
          const params = new URL(url, "http://local").searchParams
          if (params.get("search") === "QT-000001") return page([older])
          if (params.has("cursor")) return page([older])
          return page([newer], "2026-09-29T10:00:00Z~newer")
        }
        return json([])
      })
    )

    renderWorkspace()
    const user = userEvent.setup()
    expect(
      await screen.findByRole("button", { name: /QT-000250/ })
    ).toBeInTheDocument()
    const search = screen.getByRole("textbox", { name: "Search planned sales" })
    await user.type(search, "QT-000001")
    expect(
      await screen.findByRole("button", { name: /QT-000001/ })
    ).toBeInTheDocument()
    expect(requests.some((url) => url.includes("search=QT-000001"))).toBe(true)

    await user.clear(search)
    expect(
      await screen.findByRole("button", { name: /QT-000250/ })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Load more plans" }))
    expect(
      await screen.findByRole("button", { name: /QT-000001/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Load more plans" })).toBeNull()
  })

  it("keeps search and direct filters available on mobile", async () => {
    vi.stubGlobal("innerWidth", 390)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.includes("/api/sales-work/page")) return page([])
        return json([])
      })
    )

    renderWorkspace()
    const user = userEvent.setup()
    const search = await screen.findByRole("textbox", {
      name: "Search planned sales",
    })
    expect(search).toHaveAttribute("placeholder", "Search plans or customers")
    expect(
      screen.getByRole("combobox", { name: "Filter by stage" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Filter by type" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", { name: "Planning view" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "No planned sales yet" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Board" }))
    expect(
      screen.getByRole("heading", { name: "No planned sales yet" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Board view" })).toBeNull()
    await user.type(search, "Maya")
    expect(
      screen.getByRole("textbox", { name: "Search planned sales" })
    ).toHaveValue("Maya")
    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(search).toHaveValue("")
    expect(search).toHaveFocus()
  })

  it("keeps search and stage filters when switching between table and board", async () => {
    const summaries: SalesWorkSummary[] = [
      {
        id: "held-1",
        work_number: "HC-000001",
        kind: "held_cart",
        status: "draft",
        version: 1,
        party_id: null,
        party_name: null,
        total: "10.00",
        line_count: 1,
        updated_at: "2026-09-22T10:00:00Z",
      },
      {
        id: "quote-1",
        work_number: "QT-000001",
        kind: "quotation",
        status: "issued",
        version: 2,
        party_id: "customer-1",
        party_name: "Maya Stores",
        total: "24.00",
        line_count: 2,
        updated_at: "2026-09-21T10:00:00Z",
      },
      {
        id: "order-1",
        work_number: "SO-000001",
        kind: "sales_order",
        status: "fulfilled",
        version: 3,
        party_id: "customer-2",
        party_name: "Doha Shop",
        total: "50.00",
        line_count: 1,
        updated_at: "2026-09-20T10:00:00Z",
      },
    ]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.includes("/api/sales-work/page")) return page(summaries)
        return json([])
      })
    )

    renderWorkspace()
    const user = userEvent.setup()
    const search = await screen.findByRole("textbox", {
      name: "Search planned sales",
    })
    const table = await screen.findByRole("region", { name: "Table view" })
    expect(
      screen.queryByText(
        "Hold a cart, prepare a quotation, or accept a non-reserving sales order before posting any sale."
      )
    ).toBeNull()
    expect(
      within(table).getByRole("button", { name: /HC-000001/ })
    ).toBeInTheDocument()

    await user.type(search, "Maya")
    expect(
      await screen.findByRole("button", { name: /QT-000001/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /HC-000001/ })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Board" }))
    const board = screen.getByRole("region", { name: "Board view" })
    expect(
      within(board).getByRole("button", { name: /QT-000001/ })
    ).toBeInTheDocument()
    expect(
      within(board).queryByRole("button", { name: /HC-000001/ })
    ).toBeNull()
    await user.click(screen.getByRole("button", { name: "Table" }))
    expect(search).toHaveValue("Maya")

    await user.clear(search)
    const stageFilter = screen.getByRole("combobox", {
      name: "Filter by stage",
    })
    expect(stageFilter).toHaveTextContent("Stage:All")
    await user.click(stageFilter)
    await user.click(await screen.findByRole("option", { name: "Closed" }))
    expect(stageFilter).toHaveTextContent("Stage:Closed")
    expect(
      await screen.findByRole("button", { name: /SO-000001/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /QT-000001/ })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Board" }))
    expect(
      within(screen.getByRole("region", { name: "Board view" })).getByRole(
        "region",
        { name: "Closed stage" }
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /SO-000001/ })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "New planned sale" }))
    await user.click(screen.getByRole("button", { name: "Back to planning" }))
    expect(screen.getByRole("button", { name: "Board" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    const restoredStageFilter = screen.getByRole("combobox", {
      name: "Filter by stage",
    })
    expect(restoredStageFilter).toHaveTextContent("Stage:Closed")

    await user.click(restoredStageFilter)
    await user.click(await screen.findByRole("option", { name: "All" }))
    await user.click(screen.getByRole("combobox", { name: "Filter by type" }))
    await user.click(await screen.findByRole("option", { name: "Held carts" }))
    expect(
      screen.getByRole("button", { name: /HC-000001/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /QT-000001/ })).toBeNull()
  })

  it("shows non-reserving revalidation and sends the explicit refresh choice", async () => {
    const item = plannedSale()
    const requests: { url: string; body?: unknown }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.endsWith("/api/sales-work/work-1/accept")) {
          requests.push({
            url,
            body:
              typeof init?.body === "string"
                ? JSON.parse(init.body)
                : undefined,
          })
          return json({
            ...item,
            status: "accepted",
            kind: "sales_order",
            version: 3,
            has_price_changes: false,
          })
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.includes("/api/sales-work/page")) return page([item])
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/variants")) return json([])
        if (url.endsWith("/api/services")) return json([])
        if (url.includes("/api/devices")) return json([])
        if (url.endsWith("/api/periods/open")) return json([])
        return json([])
      })
    )

    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /QT-000001/ }))
    expect(screen.getByText("Non-reserving workflow")).toBeInTheDocument()
    expect(screen.getByText("Current catalog differs")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Refresh prices and accept" })
    )

    await waitFor(() => expect(requests).toHaveLength(1))
    expect(requests[0]?.body).toEqual({
      expected_version: 2,
      revalidation_token: "token-refresh",
      price_action: "refresh",
    })
  })

  it("shows promotion-adjusted previews so the reviewed amount equals the accepted amount", async () => {
    const item = plannedSale()
    Object.assign(item, {
      total: "20.00",
      keep_preview: { gross: "20.00", discount: "2.00", net: "18.00" },
      refresh_preview: { gross: "24.00", discount: "2.40", net: "21.60" },
    })
    const requests: { url: string; body?: unknown }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.endsWith("/api/sales-work/work-1/accept")) {
          requests.push({
            url,
            body:
              typeof init?.body === "string"
                ? JSON.parse(init.body)
                : undefined,
          })
          return json({
            ...item,
            status: "accepted",
            kind: "sales_order",
            version: 3,
            has_price_changes: false,
          })
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.includes("/api/sales-work/page")) return page([item])
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/variants")) return json([])
        if (url.endsWith("/api/services")) return json([])
        if (url.includes("/api/devices")) return json([])
        if (url.endsWith("/api/periods/open")) return json([])
        return json([])
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /QT-000001/ }))
    // Stale captured gross stays visible, but each acceptance action shows
    // its own promotion-adjusted discount/net before acceptance.
    expect(screen.getByText(/Captured total/)).toBeInTheDocument()
    expect(screen.getByText(/Accept captured prices:/)).toBeInTheDocument()
    expect(screen.getByText(/Refresh prices and accept:/)).toBeInTheDocument()
    const keepButton = screen.getByRole("button", {
      name: "Accept captured prices · QAR 18.00",
    })
    expect(keepButton).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Refresh prices and accept · QAR 21.60",
      })
    ).toBeInTheDocument()
    // The reviewed keep net is the amount acceptance freezes.
    await user.click(keepButton)
    await waitFor(() => expect(requests).toHaveLength(1))
    expect(requests[0]?.body).toEqual({
      expected_version: 2,
      revalidation_token: "token-current",
      price_action: "keep",
    })
  })

  it("does not expose acceptance to a cashier", async () => {
    authMock.user = { id: "cashier-1", username: "cashier", role: "cashier" }
    const item = plannedSale()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.includes("/api/sales-work/page")) return page([item])
        return json([])
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /QT-000001/ }))
    expect(
      screen.queryByRole("button", { name: "Accept captured prices" })
    ).not.toBeInTheDocument()
  })

  it("permits a zero-cent fulfillment review with no settlement", async () => {
    const item = plannedSale()
    Object.assign(item, {
      work_number: "SO-000001",
      kind: "sales_order",
      status: "accepted",
      version: 3,
      total: "0.01",
      has_price_changes: false,
    })
    Object.assign(item.lines[0], {
      kind: "service",
      variant_id: null,
      service_id: "service-1",
      item_name: "Tiny service",
      sku: null,
      quantity: "1.0000",
      unit_price: "0.01",
      line_amount: "0.01",
      remaining_amount: "0.01",
      net_entitlement: "0.00",
      fulfilled_net_entitlement: "0.00",
      remaining_net_entitlement: "0.00",
      fulfillment_value_mode: "allocated_entitlement",
      current_unit_price: "0.01",
      price_changed: false,
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.includes("/api/sales-work/page")) return page([item])
        if (url.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "September", starts_on: "2026-09-01" },
          ])
        return json([])
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /SO-000001/ }))
    await user.type(screen.getByLabelText(/Tiny service · up to/), "0.1")
    await user.click(screen.getByRole("combobox", { name: "Period" }))
    await user.click(await screen.findByRole("option", { name: /September/ }))
    expect(
      screen.getByText(
        "Frozen net remaining: QAR 0.00 · already fulfilled QAR 0.00"
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Review fulfillment" })
    ).toBeEnabled()
  })

  it("uses legacy per-movement preview for a partially fulfilled order", async () => {
    const item = plannedSale()
    Object.assign(item, {
      work_number: "SO-LEGACY-1",
      kind: "sales_order",
      status: "partially_fulfilled",
      version: 4,
      total: "0.02",
      has_price_changes: false,
    })
    Object.assign(item.lines[0], {
      kind: "service",
      variant_id: null,
      service_id: "service-1",
      item_name: "Legacy tiny service",
      sku: null,
      quantity: "1.8000",
      unit_price: "0.01",
      line_amount: "0.02",
      fulfilled_quantity: "1.0000",
      remaining_quantity: "0.8000",
      fulfilled_amount: "0.02",
      remaining_amount: "0.01",
      fulfillment_value_mode: "legacy_per_movement",
      current_unit_price: "0.01",
      price_changed: false,
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.includes("/api/sales-work/page")) return page([item])
        if (url.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "September", starts_on: "2026-09-01" },
          ])
        if (url.endsWith("/api/cash-sessions")) return json([])
        return json([])
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /SO-LEGACY-1/ }))
    await user.type(screen.getByLabelText(/Legacy tiny service · up to/), "0.8")
    await user.click(screen.getByRole("combobox", { name: "Period" }))
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.type(screen.getByLabelText("On account QAR"), "0.01")
    expect(
      screen.getByRole("button", { name: "Review fulfillment" })
    ).toBeEnabled()
  })

  it("lets an owner hold order quantities and shows Qatar expiry", async () => {
    const item = plannedSale()
    Object.assign(item, {
      work_number: "SO-000009",
      kind: "sales_order",
      status: "accepted",
      version: 3,
      has_price_changes: false,
    })
    const requests: { url: string; body?: unknown }[] = []
    const holds = [
      {
        id: "hold-1",
        work_item_id: "work-1",
        work_line_id: "line-1",
        variant_id: "variant-1",
        device_id: null,
        location_id: "loc-1",
        location_code: "MAIN",
        quantity: "1.0000",
        status: "active",
        expires_at: "2026-10-01T20:00:00Z",
        release_reason: "",
        created_at: "2026-09-20T10:00:00Z",
        updated_at: "2026-09-20T10:00:00Z",
      },
    ]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.endsWith("/api/sales-work/work-1/reservations")) {
          if (init?.method === "POST") {
            requests.push({
              url,
              body:
                typeof init?.body === "string"
                  ? JSON.parse(init.body)
                  : undefined,
            })
            return json(holds)
          }
          return json(holds)
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.includes("/api/sales-work/page")) return page([item])
        if (url.endsWith("/api/periods/open")) return json([])
        return json([])
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /SO-000009/ }))
    expect(
      await screen.findByText("Stock holds (optional reservation)")
    ).toBeInTheDocument()
    expect(screen.getByText("1.0000 units")).toBeInTheDocument()
    // 2026-10-01T20:00Z renders as 23:00 Qatar time.
    expect(screen.getByText(/expires .* Qatar/)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/USB-C Cable · remaining/), "1")
    // Wall time entered as Asia/Qatar: 23:00 Qatar submits 20:00Z even when
    // the browser runs in another timezone.
    await user.type(
      screen.getByLabelText(/Optional expiry, Asia\/Qatar time/),
      "2026-10-01T23:00"
    )
    await user.click(
      screen.getByRole("button", { name: "Reserve entered quantities" })
    )
    await waitFor(() => expect(requests).toHaveLength(1))
    const body = requests[0]?.body as { lines: unknown[]; expires_at: string }
    expect(body.lines).toEqual([{ work_line_id: "line-1", quantity: "1" }])
    expect(body.expires_at).toBe("2026-10-01T20:00:00.000Z")
  })

  it("keeps reservation actions away from a cashier", async () => {
    authMock.user = { id: "cashier-1", username: "cashier", role: "cashier" }
    const item = plannedSale()
    Object.assign(item, {
      work_number: "SO-000010",
      kind: "sales_order",
      status: "accepted",
      version: 3,
      has_price_changes: false,
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.endsWith("/api/sales-work/work-1/reservations")) return json([])
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.includes("/api/sales-work/page")) return page([item])
        return json([])
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /SO-000010/ }))
    expect(
      await screen.findByText("Stock holds (optional reservation)")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Reserve entered quantities" })
    ).not.toBeInTheDocument()
    expect(screen.getByText(/Only owners and accountants/)).toBeInTheDocument()
  })

  it("blocks acceptance when live availability is false and offers refresh", async () => {
    const item = plannedSale()
    item.has_availability_changes = true
    item.lines[0].available = false
    item.lines[0].availability_reason = "Only 0.0000 available"
    const summary: SalesWorkSummary = {
      id: item.id,
      work_number: item.work_number,
      kind: item.kind,
      status: item.status,
      version: item.version,
      party_id: item.party_id,
      party_name: item.party_name,
      total: item.total,
      line_count: item.lines.length,
      updated_at: item.updated_at,
    }
    let detailFetches = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.endsWith("/api/sales-work/work-1")) {
          detailFetches += 1
          return json(item)
        }
        if (url.includes("/api/sales-work/page")) return page([summary])
        return json([])
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /QT-000001/ }))
    expect(
      screen.getByRole("button", { name: "Accept captured prices" })
    ).toBeDisabled()
    expect(detailFetches).toBe(1)
    expect(screen.getByText("Only 0.0000 available")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Refresh current conditions" })
    )
    await waitFor(() => expect(detailFetches).toBe(2))
  })
  it.each(["issue", "accept", "cancel"] as const)(
    "locks detail during %s and preserves the draft after rejection",
    async (action) => {
      const item: SalesWorkItem = {
        ...plannedSale(),
        kind: action === "accept" ? "sales_order" : "quotation",
        status: "draft",
      }
      const response = deferredResponse()
      const requests: { url: string; body: unknown }[] = []
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = input instanceof Request ? input.url : input.toString()
          if (init?.method === "POST") {
            requests.push({
              url,
              body:
                typeof init.body === "string" ? JSON.parse(init.body) : null,
            })
            return response.promise
          }
          if (url.endsWith("/api/sales-work/work-1")) return json(item)
          if (url.includes("/api/sales-work/page")) return page([item])
          return json([])
        })
      )
      renderWorkspace()
      const user = userEvent.setup()
      await user.click(await screen.findByRole("button", { name: /QT-000001/ }))
      const actionName =
        action === "issue"
          ? "Issue quotation"
          : action === "accept"
            ? "Accept captured prices"
            : "Cancel"
      await user.click(screen.getByRole("button", { name: actionName }))
      await waitFor(() => expect(requests).toHaveLength(1))
      for (const button of screen
        .getAllByRole("button")
        .filter(
          (button) => button.getAttribute("aria-label") !== "Toggle Sidebar"
        )) {
        expect(button).toBeDisabled()
        await user.click(button)
      }
      expect(
        screen.getByRole("heading", { name: "QT-000001" })
      ).toBeInTheDocument()
      expect(requests).toEqual([
        {
          url: expect.stringMatching(
            new RegExp(`/api/sales-work/work-1/${action}$`)
          ),
          body:
            action === "accept"
              ? {
                  expected_version: 2,
                  revalidation_token: "token-current",
                  price_action: "keep",
                }
              : { expected_version: 2 },
        },
      ])
      response.resolve(
        json(
          {
            error: {
              code: "conflict",
              message: "Work changed; review it again",
            },
          },
          409
        )
      )
      expect(
        await screen.findByText(/Work changed; review it again/)
      ).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Back to list" })).toBeEnabled()
      await user.click(screen.getByRole("button", { name: "Edit draft" }))
      expect(
        screen.getByRole("heading", { name: "Edit QT-000001" })
      ).toBeInTheDocument()
      expect(screen.getByLabelText("Quantity")).toHaveValue("2.0000")
      expect(screen.getByLabelText("Unit price")).toHaveValue("10.00")
      expect(screen.getByLabelText("Memo")).toHaveValue("September quote")
      expect(requests).toHaveLength(1)
    }
  )

  it.each(["double click", "same-event burst"] as const)(
    "sends one acceptance for a %s until request and refresh settle",
    async (clickMode) => {
      const item = plannedSale()
      const response = deferredResponse()
      const refreshResponse = deferredResponse()
      const requests: unknown[] = []
      let pageReads = 0
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = input instanceof Request ? input.url : input.toString()
          if (url.endsWith("/api/sales-work/work-1/accept")) {
            requests.push(
              typeof init?.body === "string" ? JSON.parse(init.body) : null
            )
            return response.promise
          }
          if (url.endsWith("/api/sales-work/work-1")) return json(item)
          if (url.includes("/api/sales-work/page")) {
            pageReads += 1
            return pageReads > 1 ? refreshResponse.promise : page([item])
          }
          return json([])
        })
      )
      renderWorkspace()
      const user = userEvent.setup()
      await user.click(await screen.findByRole("button", { name: /QT-000001/ }))
      const accept = screen.getByRole("button", {
        name: "Accept captured prices",
      })
      if (clickMode === "double click") {
        await user.dblClick(accept)
      } else {
        // Both events see the same render; the synchronous guard must own the claim.
        act(() => {
          fireEvent.click(accept)
          fireEvent.click(accept)
        })
      }
      await waitFor(() => expect(requests).toHaveLength(1))
      expect(requests).toEqual([
        {
          expected_version: 2,
          revalidation_token: "token-current",
          price_action: "keep",
        },
      ])
      response.resolve(
        json({ ...item, kind: "sales_order", status: "accepted", version: 3 })
      )
      await waitFor(() => expect(pageReads).toBe(2))
      expect(
        screen.getByRole("button", { name: "Back to list" })
      ).toBeDisabled()
      await user.click(screen.getByRole("button", { name: "Cancel" }))
      expect(requests).toHaveLength(1)
      refreshResponse.resolve(
        page([{ ...item, kind: "sales_order", status: "accepted", version: 3 }])
      )
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Back to list" })
        ).toBeEnabled()
      )
    }
  )

  it("locks detail through the awaited refresh after lifecycle success", async () => {
    const item = plannedSale()
    const refreshResponse = deferredResponse()
    let pageReads = 0
    const requests: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (init?.method === "POST") {
          requests.push(url)
          return json({
            ...item,
            kind: "sales_order",
            status: "accepted",
            version: 3,
          })
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.includes("/api/sales-work/page")) {
          pageReads += 1
          return pageReads > 1 ? refreshResponse.promise : page([item])
        }
        return json([])
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /QT-000001/ }))
    await user.click(
      screen.getByRole("button", { name: "Accept captured prices" })
    )
    await waitFor(() => expect(pageReads).toBe(2))
    expect(screen.getByRole("button", { name: "Back to list" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Back to list" }))
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(requests).toHaveLength(1)
    refreshResponse.resolve(
      page([{ ...item, kind: "sales_order", status: "accepted", version: 3 }])
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Back to list" })).toBeEnabled()
    )
    expect(screen.getByText("Sales order · Accepted")).toBeInTheDocument()
  })

  it("locks fulfillment, reservations and invoice navigation and retains exact work after rejection", async () => {
    const item: SalesWorkItem = {
      ...plannedSale(),
      kind: "sales_order",
      status: "partially_fulfilled",
      work_number: "SO-000001",
      version: 4,
      has_price_changes: false,
      fulfillments: [
        {
          id: "fulfillment-previous",
          document_id: "invoice-original",
          document_number: "INV-000001",
          total: "10.00",
          posted_at: "2026-09-20T10:05:00Z",
        },
      ],
    }
    const response = deferredResponse()
    const requests: { url: string; body: unknown }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (init?.method === "POST") {
          requests.push({
            url,
            body: typeof init.body === "string" ? JSON.parse(init.body) : null,
          })
          return response.promise
        }
        if (url.endsWith("/api/sales-work/work-1")) return json(item)
        if (url.includes("/api/sales-work/page")) return page([item])
        if (url.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "September", starts_on: "2026-09-01" },
          ])
        return json([])
      })
    )
    renderWorkspace()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /SO-000001/ }))
    await user.type(screen.getByLabelText(/USB-C Cable · up to/), "1.0000")
    await user.click(screen.getByRole("combobox", { name: "Period" }))
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.type(screen.getByLabelText("On account QAR"), "10.00")
    const reservationQuantity = await screen.findByLabelText(
      /USB-C Cable · remaining/
    )
    await user.type(reservationQuantity, "0.5000")
    const invoice = screen.getByRole("link", { name: /INV-000001/ })
    expect(invoice).toHaveAttribute("href", "/documents/invoice-original")
    await user.click(screen.getByRole("button", { name: "Review fulfillment" }))
    expect(screen.getByText("Ready to post QAR 10.00")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Confirm and post fulfillment" })
    )
    await waitFor(() => expect(requests).toHaveLength(1))
    expect(requests[0]).toEqual({
      url: expect.stringMatching(/\/api\/sales-work\/work-1\/fulfillments$/),
      body: {
        idempotency_key: expect.any(String),
        expected_version: 4,
        period_id: "period-1",
        memo: "Sales order fulfillment",
        lines: [{ work_line_id: "line-1", quantity: "1.0000" }],
        settlements: [{ method: "on_account", amount: "10.00" }],
      },
    })
    for (const name of [
      "Back to list",
      "Back to payment",
      "Cancel",
      "Posting…",
      "Reserve entered quantities",
    ]) {
      const button = screen.getByRole("button", { name })
      expect(button).toBeDisabled()
      await user.click(button)
    }
    expect(reservationQuantity).toBeDisabled()
    await user.type(reservationQuantity, "9")
    expect(reservationQuantity).toHaveValue("0.5000")
    expect(invoice).toHaveAttribute("aria-disabled", "true")
    expect(invoice).toHaveAttribute("tabindex", "-1")
    await user.click(invoice)
    expect(screen.queryByText("Invoice")).not.toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "SO-000001" })
    ).toBeInTheDocument()
    expect(requests).toHaveLength(1)
    response.resolve(
      json(
        { error: { code: "conflict", message: "Order version changed" } },
        409
      )
    )
    expect(await screen.findByText(/Order version changed/)).toBeInTheDocument()
    expect(screen.getByText("Ready to post QAR 10.00")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Confirm and post fulfillment" })
    ).toBeEnabled()
    expect(invoice).not.toHaveAttribute("aria-disabled")
    expect(invoice).not.toHaveAttribute("tabindex")
    await user.click(screen.getByRole("button", { name: "Back to payment" }))
    expect(screen.getByLabelText(/USB-C Cable · up to/)).toHaveValue("1.0000")
    expect(screen.getByLabelText("On account QAR")).toHaveValue("10.00")
    expect(screen.getByRole("combobox", { name: "Period" })).toHaveTextContent(
      "September"
    )
    expect(reservationQuantity).toHaveValue("0.5000")
    expect(requests).toHaveLength(1)
  })
  it("opens quick customer creation from the draft and selects the saved customer", async () => {
    const created = {
      id: "customer-new",
      display_name: "Noor Trading",
      is_customer: true,
      is_supplier: false,
      is_active: true,
    }
    let partyCreated = false
    const partyWrites: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.endsWith("/api/parties") && init?.method === "POST") {
          if (typeof init.body === "string") partyWrites.push(init.body)
          partyCreated = true
          return json(created)
        }
        if (url.endsWith("/api/parties"))
          return json(partyCreated ? [created] : [])
        if (url.includes("/api/sales-work/page")) return page([])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(
      await screen.findByRole("button", { name: "New planned sale" })
    )
    await user.click(screen.getByRole("button", { name: "Add customer" }))
    const sheet = await screen.findByRole("dialog", { name: "Add customer" })
    await user.type(
      within(sheet).getByRole("textbox", { name: /name/i }),
      "Noor Trading"
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Save and select" })
    )
    await waitFor(() => expect(partyWrites).toHaveLength(1))
    expect(JSON.parse(partyWrites[0])).toMatchObject({
      display_name: "Noor Trading",
      is_customer: true,
      source_context: "sale",
    })
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Add customer" })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole("combobox", { name: "Customer" })
    ).toHaveTextContent("Noor Trading")
    expect(
      screen.getByRole("heading", { name: "Plan a sale" })
    ).toBeInTheDocument()
  })
})
