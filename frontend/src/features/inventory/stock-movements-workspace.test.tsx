import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser, StockMovement } from "@/lib/types"
import { StockMovementsWorkspace } from "./stock-movements-workspace"

const authMock = vi.hoisted(() => ({
  user: { id: "u1", username: "books", role: "accountant" } as AuthUser,
}))
const originalViewportWidth = window.innerWidth

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: authMock.user,
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

afterEach(() => {
  authMock.user = { id: "u1", username: "books", role: "accountant" }
  vi.unstubAllGlobals()
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: originalViewportWidth,
  })
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function renderWorkspace() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute()
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/stock-movements",
    component: () => (
      <QueryClientProvider client={queryClient}>
        <StockMovementsWorkspace />
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: createMemoryHistory({ initialEntries: ["/stock-movements"] }),
  })
  return render(<RouterProvider router={router} />)
}

function movement(
  id: string,
  legacy = false,
  overrides: Partial<StockMovement> = {}
): StockMovement {
  return {
    id,
    occurred_at: "2026-02-02T10:00:00Z",
    event_kind: "sale",
    quantity: "-1",
    base_unit_symbol: "pc",
    pack_name: null,
    pack_symbol: null,
    transaction_quantity: null,
    unit_cost: "5.00",
    value_amount: "-5.00",
    location_id: "loc-1",
    location_code: "MAIN",
    location_name: "Current location",
    location_provenance: legacy
      ? "legacy_current_shop_backfill"
      : "captured_current_shop",
    variant_id: "variant-1",
    sku: "MOVE-Q",
    variant_name: "Quantity stock",
    product_name: "Movement product",
    device_id: null,
    document_id: "document-1",
    document_number: "SALE-0001",
    document_type: "sale",
    journal_id: "journal-1",
    actor_username: "books",
    reason: "Counter sale",
    ...overrides,
  }
}

function mockDependencies(movementResponse: Response | (() => Response)) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations")) return json([])
      if (input.endsWith("/api/variants")) return json([])
      if (input.endsWith("/api/devices"))
        return json([
          {
            id: "dev-7",
            identifiers: [
              { identifier_type: "imei", value: "490154203237518" },
            ],
          },
        ])
      // Exact lookups for numbers beyond the loaded device list.
      if (input.endsWith("/api/devices?imei=356938035643809"))
        return json([
          {
            id: "dev-900",
            identifiers: [
              { identifier_type: "imei", value: "356938035643809" },
            ],
          },
        ])
      if (input.includes("/api/devices?")) return json([])
      if (input.includes("/api/inventory/stock-movements")) {
        return typeof movementResponse === "function"
          ? movementResponse()
          : movementResponse.clone()
      }
      return json({ error: { code: "not_found", message: input } }, 404)
    })
  )
}

function requestedUrls() {
  return vi
    .mocked(fetch)
    .mock.calls.map(([input]) =>
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    )
}

describe("StockMovementsWorkspace", () => {
  it("renders posted facts, document navigation, legacy provenance, and stable next-page requests", async () => {
    const urls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        urls.push(input)
        if (input.endsWith("/api/inventory/locations")) return json([])
        if (input.endsWith("/api/variants")) return json([])
        if (input.endsWith("/api/devices")) return json([])
        if (input.includes("cursor=")) {
          return json({
            rows: [movement("movement-b")],
            next_cursor: null,
            limit: 50,
          })
        }
        return json({
          rows: [movement("movement-c", true)],
          next_cursor: "2026-02-02T10:00:00+00:00~movement-c",
          limit: 50,
        })
      })
    )
    const user = userEvent.setup()
    renderWorkspace()

    expect(await screen.findByText("SALE-0001")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "SALE-0001" })).toHaveAttribute(
      "href",
      "/documents/document-1"
    )
    await user.click(
      screen.getByRole("button", {
        name: /View stock history details for Movement product/,
      })
    )
    expect(
      screen.getByText(/original location was not recorded/i)
    ).toBeInTheDocument()
    // Times are Qatar time, named as on documents: the register column and
    // the details row.
    expect(screen.getAllByText("Date (Qatar time)")).toHaveLength(2)
    await user.click(screen.getByRole("button", { name: "Close details" }))

    await user.click(screen.getByRole("button", { name: "Next page" }))
    await waitFor(() =>
      expect(urls.some((url) => url.includes("cursor="))).toBe(true)
    )
  })

  it("shows empty and recoverable error states", async () => {
    let attempts = 0
    mockDependencies(() => {
      attempts += 1
      return attempts === 1
        ? json({ error: { code: "temporary", message: "Try again" } }, 400)
        : json({ rows: [], next_cursor: null, limit: 50 })
    })
    const user = userEvent.setup()
    renderWorkspace()

    expect(
      await screen.findByText("Could not load stock history")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("No stock history yet")).toBeInTheDocument()
  })

  it("shows no-results with Clear filters when filters hide every movement", async () => {
    mockDependencies(json({ rows: [], next_cursor: null, limit: 50 }))
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("No stock history yet")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Filters/ }))
    await user.type(
      await screen.findByLabelText("IMEI or serial number"),
      "490154203237518"
    )
    await user.click(screen.getByRole("button", { name: "Apply filters" }))
    expect(
      await screen.findByText("No matching stock history")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(await screen.findByText("No stock history yet")).toBeInTheDocument()
  })

  it("explains an IMEI or serial number that matches no device", async () => {
    const urls: string[] = []
    mockDependencies(json({ rows: [], next_cursor: null, limit: 50 }))
    const recorded = vi.mocked(fetch)
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("No stock history yet")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Filters/ }))
    await user.type(
      await screen.findByLabelText("IMEI or serial number"),
      "000000000000000"
    )
    await user.click(screen.getByRole("button", { name: "Apply filters" }))
    expect(
      await screen.findByText("No device has this IMEI or serial number.")
    ).toBeInTheDocument()
    for (const [input] of recorded.mock.calls)
      urls.push(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url
      )
    expect(urls.some((url) => url.includes("device_id="))).toBe(false)
  })

  it("finds a device beyond the loaded list by its exact IMEI", async () => {
    mockDependencies(json({ rows: [], next_cursor: null, limit: 50 }))
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("No stock history yet")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Filters/ }))
    await user.type(
      await screen.findByLabelText("IMEI or serial number"),
      "356938035643809"
    )
    await user.click(screen.getByRole("button", { name: "Apply filters" }))
    await waitFor(() =>
      expect(
        requestedUrls().some((url) => url.includes("device_id=dev-900"))
      ).toBe(true)
    )
    expect(
      screen.queryByText("No device has this IMEI or serial number.")
    ).not.toBeInTheDocument()
  })

  it("says when the IMEI or serial number could not be checked", async () => {
    mockDependencies(json({ rows: [], next_cursor: null, limit: 50 }))
    const base = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input, init) =>
      typeof input === "string" && input.includes("/api/devices?")
        ? Promise.reject(new TypeError("Failed to fetch"))
        : base(input, init)
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("No stock history yet")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Filters/ }))
    await user.type(
      await screen.findByLabelText("IMEI or serial number"),
      "111111111111111"
    )
    await user.click(screen.getByRole("button", { name: "Apply filters" }))
    expect(
      await screen.findByText(
        "We couldn't check this IMEI or serial number. Try again."
      )
    ).toBeInTheDocument()
    expect(requestedUrls().some((url) => url.includes("device_id="))).toBe(
      false
    )
  })

  it("does not expose values to cashiers", async () => {
    authMock.user = { id: "u2", username: "till", role: "cashier" }
    vi.stubGlobal("fetch", vi.fn())
    renderWorkspace()

    expect(
      await screen.findByText("Stock history is restricted")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "An owner or accountant can view inventory costs and values."
      )
    ).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("names devices by identifier instead of raw device ids", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/locations")) return json([])
        if (input.endsWith("/api/variants")) return json([])
        if (input.endsWith("/api/devices"))
          return json([
            {
              id: "dev-7",
              identifiers: [
                { identifier_type: "imei", value: "490154203237518" },
              ],
            },
          ])
        if (input.includes("/api/inventory/stock-movements")) {
          return json({
            rows: [movement("movement-x", false, { device_id: "dev-7" })],
            next_cursor: null,
            limit: 50,
          })
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    renderWorkspace()

    expect(await screen.findByText(/490154203237518/)).toBeInTheDocument()
    expect(screen.queryByText(/dev-7/)).not.toBeInTheDocument()
  })

  it("names purchases plainly and trims quantity zeros", async () => {
    mockDependencies(
      json({
        rows: [
          movement("purchase-in", false, {
            event_kind: "receipt",
            document_type: "supplier_purchase",
            quantity: "5.0000",
            location_id: "loc_current_shop",
            location_code: "MAIN",
            location_name: "Current shop",
          }),
          movement("bought-in", false, {
            event_kind: "receipt",
            document_type: "customer_purchase",
            quantity: "1.5000",
          }),
        ],
        next_cursor: null,
        limit: 50,
      })
    )
    renderWorkspace()

    expect(await screen.findByText("Purchase")).toBeInTheDocument()
    expect(screen.getByText("Bought from customer")).toBeInTheDocument()
    expect(screen.getAllByText(/^5( |$)/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/^1\.5( |$)/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/5\.0000/)).not.toBeInTheDocument()
    expect(screen.queryByText(/MAIN/)).not.toBeInTheDocument()
  })

  it("distinguishes transactional returns from sale and purchase reversals", async () => {
    mockDependencies(
      json({
        rows: [
          movement("sale-reversal", false, {
            event_kind: "return_in",
            document_type: "reversal",
          }),
          movement("purchase-reversal", false, {
            event_kind: "return_out",
            document_type: "reversal",
          }),
          movement("sale-return", false, {
            event_kind: "return_in",
            document_type: "sale_return",
          }),
          movement("purchase-return", false, {
            event_kind: "return_out",
            document_type: "purchase_return",
          }),
        ],
        next_cursor: null,
        limit: 50,
      })
    )
    renderWorkspace()

    expect(
      await screen.findByText("Stock in · cancellation")
    ).toBeInTheDocument()
    expect(screen.getByText("Stock out · cancellation")).toBeInTheDocument()
    expect(screen.getByText("Customer return in")).toBeInTheDocument()
    expect(screen.getByText("Supplier return out")).toBeInTheDocument()
  })

  it("labels transfer legs by where they came from, not as adjustments", async () => {
    mockDependencies(
      json({
        rows: [
          movement("out", false, {
            event_kind: "adjustment",
            document_type: null,
            location_provenance: "transfer_dispatch",
          }),
          movement("in", false, {
            event_kind: "adjustment",
            document_type: null,
            location_provenance: "transfer_receipt",
          }),
          movement("back", false, {
            event_kind: "adjustment",
            document_type: null,
            location_provenance: "transfer_return",
          }),
        ],
        next_cursor: null,
        limit: 50,
      })
    )
    renderWorkspace()

    expect(await screen.findByText("Transfer out")).toBeInTheDocument()
    expect(screen.getByText("Transfer in")).toBeInTheDocument()
    expect(screen.getByText("Transfer returned")).toBeInTheDocument()
    expect(screen.queryByText("Stock correction")).not.toBeInTheDocument()
  })

  it("renders a near-midnight instant in Qatar shop time", async () => {
    mockDependencies(
      json({
        rows: [
          movement("near-midnight", false, {
            occurred_at: "2026-02-02T21:30:00Z",
          }),
        ],
        next_cursor: null,
        limit: 50,
      })
    )
    renderWorkspace()

    // 21:30 UTC is already the next business day in Qatar (UTC+3).
    expect(await screen.findByText(/3 Feb 2026, 00:30/)).toBeInTheDocument()
    expect(screen.queryByText(/UTC/)).not.toBeInTheDocument()
  })

  it("shows and recovers failed location filter options", async () => {
    let locationAttempts = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/locations")) {
          locationAttempts += 1
          return locationAttempts === 1
            ? json({ error: { code: "temporary", message: "Try again" } }, 400)
            : json([
                {
                  id: "loc-1",
                  code: "MAIN",
                  name: "Current location",
                  is_active: true,
                  is_current: true,
                  can_be_current: true,
                  created_at: "2026-02-01T00:00:00Z",
                  updated_at: "2026-02-01T00:00:00Z",
                },
              ])
        }
        if (input.endsWith("/api/variants")) return json([])
        if (input.endsWith("/api/devices")) return json([])
        if (input.includes("/api/inventory/stock-movements")) {
          return json({ rows: [], next_cursor: null, limit: 50 })
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: /^Filters/ }))

    expect(
      await screen.findByText("Could not load location filters")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(
        screen.queryByText("Could not load location filters")
      ).not.toBeInTheDocument()
    )
    expect(screen.getByRole("combobox", { name: "Location" })).toBeEnabled()
  })

  it("updates the persistent desktop details when a different movement is selected", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1440,
    })
    mockDependencies(
      json({
        rows: [
          movement("first"),
          movement("second", false, {
            product_name: "Second product",
            document_id: "document-2",
            document_number: "PUR-0002",
          }),
        ],
        next_cursor: null,
        limit: 50,
      })
    )
    const user = userEvent.setup()
    renderWorkspace()

    const details = await screen.findByRole("complementary", {
      name: "Selected stock history details",
    })
    expect(within(details).getByText("SALE-0001")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", {
        name: /View stock history details for Second product/,
      })
    )
    expect(within(details).getByText("PUR-0002")).toBeInTheDocument()
    expect(
      within(details).getByRole("link", { name: "Open source document" })
    ).toHaveAttribute("href", "/documents/document-2")
  })

  it("applies a device filter from the phone Filters popover", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    const urls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        urls.push(input)
        if (input.endsWith("/api/inventory/locations")) return json([])
        if (input.endsWith("/api/variants")) return json([])
        if (input.endsWith("/api/devices"))
          return json([
            {
              id: "dev-7",
              identifiers: [{ identifier_type: "serial", value: "SN-ABC-7" }],
            },
          ])
        if (input.includes("/api/inventory/stock-movements")) {
          return json({ rows: [], next_cursor: null, limit: 50 })
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()

    await user.click(await screen.findByRole("button", { name: "Filters" }))
    const filterPopover = screen.getByRole("dialog", { name: "Filters" })
    await user.type(
      within(filterPopover).getByRole("textbox", {
        name: "IMEI or serial number",
      }),
      "sn-abc-7"
    )
    await user.click(
      within(filterPopover).getByRole("button", { name: "Apply filters" })
    )
    await waitFor(() =>
      expect(urls.some((url) => url.includes("device_id=dev-7"))).toBe(true)
    )
    // Applied filters close the popover so the list is visible again.
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Filters" })).toBeNull()
    )
  })
})
