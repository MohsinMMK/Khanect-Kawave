import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  optionalSearchChoice,
  optionalSearchText,
  useBatchedSearchPatch,
} from "@/lib/route-search"
import type { AuthUser, StockMovement } from "@/lib/types"
import {
  MOVEMENT_VIEW_VALUES,
  type StockMovementsSearch,
} from "./stock-movement-model"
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

/** Wires `view` and `q` to the URL the way `routes/_app/stock-movements.tsx` does. */
function renderRoutedWorkspace(initialEntry = "/stock-movements") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute()
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/stock-movements",
    validateSearch: (search: Record<string, unknown>) => ({
      view: optionalSearchChoice(search.view, MOVEMENT_VIEW_VALUES),
      q: optionalSearchText(search.q),
    }),
    component: function RoutedWorkspace() {
      // The route's own type is still being inferred here, so name it.
      const search: StockMovementsSearch = pageRoute.useSearch()
      const navigate = useNavigate({ from: "/stock-movements" })
      const writeSearch = useBatchedSearchPatch<StockMovementsSearch>(
        (patch) =>
          void navigate({
            search: (previous: StockMovementsSearch) => ({
              ...previous,
              ...patch,
            }),
            replace: true,
          })
      )
      return (
        <QueryClientProvider client={queryClient}>
          <StockMovementsWorkspace
            search={search}
            onSearchChange={writeSearch}
          />
        </QueryClientProvider>
      )
    },
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  render(<RouterProvider router={router} />)
  return router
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
      const dev7 = {
        id: "dev-7",
        identifiers: [{ identifier_type: "imei", value: "490154203237518" }],
      }
      if (input.endsWith("/api/devices?imei=490154203237518"))
        return json([dev7])
      // Rows name only the devices on screen, looked up by id.
      if (input.includes("/api/devices?ids="))
        return json(decodeURIComponent(input).includes("dev-7") ? [dev7] : [])
      // Exact lookups for numbers no row shows.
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
        name: /Show stock history for Movement product/,
      })
    )
    const sheet = await screen.findByRole("dialog", {
      name: "Movement product · Quantity stock",
    })
    expect(
      within(sheet).getByText(/original location was not recorded/i)
    ).toBeInTheDocument()
    // Times are Qatar time, named as on documents: the register column and
    // the sheet's row.
    expect(screen.getAllByText("Date (Qatar time)")).toHaveLength(2)
    await user.click(within(sheet).getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", {
          name: "Movement product · Quantity stock",
        })
      ).toBeNull()
    )

    await user.click(screen.getByRole("button", { name: "Next page" }))
    await waitFor(() =>
      expect(urls.some((url) => url.includes("cursor="))).toBe(true)
    )
  })

  // Previous/Next mechanics are covered in table-pager.test.tsx.
  it("starts a view changed through the URL from the first page", async () => {
    mockDependencies(() => json({ rows: [], next_cursor: null, limit: 50 }))
    const base = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : ""
      if (!url.includes("/api/inventory/stock-movements"))
        return base(input, init)
      return url.includes("cursor=")
        ? json({ rows: [movement("movement-b")], next_cursor: null, limit: 50 })
        : json({
            rows: [movement("movement-c")],
            next_cursor: "2026-02-02T10:00:00+00:00~movement-c",
            limit: 50,
          })
    })
    const user = userEvent.setup()
    const router = renderRoutedWorkspace()

    expect(await screen.findByText("SALE-0001")).toBeInTheDocument()
    // On page 2, a link to another view (the sidebar, Back) keeps this page
    // mounted; the new view still starts from its first entry.
    await user.click(screen.getByRole("button", { name: "Next page" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Previous page" })
      ).not.toHaveAttribute("aria-disabled")
    )
    await router.navigate({
      to: "/stock-movements",
      search: { view: "sale" },
    } as never)
    await waitFor(() =>
      expect(
        requestedUrls().some((url) => url.includes("event_kind=sale"))
      ).toBe(true)
    )
    expect(
      requestedUrls().filter(
        (url) => url.includes("event_kind=sale") && url.includes("cursor=")
      )
    ).toEqual([])
  })

  it("switches the view from its tabs and writes it to the URL", async () => {
    mockDependencies(json({ rows: [], next_cursor: null, limit: 50 }))
    const user = userEvent.setup()
    const router = renderRoutedWorkspace()

    expect(await screen.findByText("No stock history yet")).toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Sales" }))

    await waitFor(() =>
      expect(router.state.location.search).toEqual({ view: "sale" })
    )
    await waitFor(() =>
      expect(
        requestedUrls().some((url) => url.includes("event_kind=sale"))
      ).toBe(true)
    )
    await user.click(screen.getByRole("tab", { name: "All entries" }))
    await waitFor(() => expect(router.state.location.search).toEqual({}))
  })

  it("downloads every CSV page by the cursor in its header, with no extra list request", async () => {
    const csvUrls: string[] = []
    const listUrls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/locations")) return json([])
        if (input.endsWith("/api/variants")) return json([])
        if (input.endsWith("/api/devices")) return json([])
        if (input.includes("format=csv")) {
          csvUrls.push(input)
          return input.includes("cursor=page-2")
            ? new Response("entry,quantity\nSecond,1\n")
            : new Response("entry,quantity\nFirst,2\n", {
                headers: { "x-next-cursor": "page-2" },
              })
        }
        if (input.includes("/api/inventory/stock-movements")) {
          listUrls.push(input)
          return json({ rows: [movement("movement-a")], next_cursor: null })
        }
        return json([])
      })
    )
    const blobs: Blob[] = []
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn((blob: Blob) => {
        blobs.push(blob)
        return "blob:stock-history"
      }),
      revokeObjectURL: vi.fn(),
    })
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
    const user = userEvent.setup()
    renderWorkspace()
    await screen.findAllByText("Date (Qatar time)")
    const listedBefore = listUrls.length

    await user.click(
      screen.getByRole("button", { name: "More stock history actions" })
    )
    const download = await screen.findByRole("menuitem", { name: "Download" })
    download.focus()
    await user.keyboard("{ArrowRight}")
    await user.click(await screen.findByRole("menuitem", { name: "CSV" }))

    await waitFor(() => expect(blobs).toHaveLength(1))
    expect(csvUrls).toHaveLength(2)
    expect(csvUrls[0]).not.toContain("cursor=")
    expect(csvUrls[1]).toContain("cursor=page-2")
    // The pages join under one header.
    expect(await blobs[0]!.text()).toBe("entry,quantity\nFirst,2\nSecond,1\n")
    expect(listUrls).toHaveLength(listedBefore)
  })

  it("looks up an IMEI or serial number exactly and says when it matches nothing or could not be checked", async () => {
    mockDependencies(json({ rows: [], next_cursor: null, limit: 50 }))
    const base = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input, init) =>
      typeof input === "string" && input.includes("imei=111111111111111")
        ? Promise.reject(new TypeError("Failed to fetch"))
        : base(input, init)
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("No stock history yet")).toBeInTheDocument()
    const applyNumber = async (value: string) => {
      // A number that finds no device keeps the filters open.
      if (!screen.queryByLabelText("IMEI or serial number"))
        await user.click(screen.getByRole("button", { name: /Filters/ }))
      const field = await screen.findByLabelText("IMEI or serial number")
      await user.clear(field)
      await user.type(field, value)
      await user.click(screen.getByRole("button", { name: "Apply filters" }))
    }

    await applyNumber("000000000000000")
    expect(
      await screen.findByText("No device has this IMEI or serial number.")
    ).toBeInTheDocument()
    expect(requestedUrls().some((url) => url.includes("device_id="))).toBe(
      false
    )

    await applyNumber("111111111111111")
    expect(
      await screen.findByText(
        "We couldn't check this IMEI or serial number. Try again."
      )
    ).toBeInTheDocument()
    expect(requestedUrls().some((url) => url.includes("device_id="))).toBe(
      false
    )

    // A device beyond the loaded list is found by its exact number.
    await applyNumber("356938035643809")
    await waitFor(() =>
      expect(
        requestedUrls().some((url) => url.includes("device_id=dev-900"))
      ).toBe(true)
    )
    expect(
      screen.queryByText("No device has this IMEI or serial number.")
    ).not.toBeInTheDocument()
  })

  it("does not expose values to cashiers and names returns, reversals and transfer legs by where they came from", async () => {
    authMock.user = { id: "u2", username: "till", role: "cashier" }
    vi.stubGlobal("fetch", vi.fn())
    renderWorkspace()

    expect(
      await screen.findByRole("heading", { name: "Stock history" })
    ).toBeInTheDocument()
    expect(screen.getByText("Not permitted")).toBeInTheDocument()
    expect(screen.getByText(/can't view stock history/)).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()

    cleanup()
    authMock.user = { id: "u1", username: "books", role: "accountant" }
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

    expect(
      await screen.findByText("Stock in · cancellation")
    ).toBeInTheDocument()
    expect(screen.getByText("Stock out · cancellation")).toBeInTheDocument()
    expect(screen.getByText("Customer return in")).toBeInTheDocument()
    expect(screen.getByText("Supplier return out")).toBeInTheDocument()
    // Transfer legs are never shown as stock corrections.
    expect(screen.getByText("Transfer out")).toBeInTheDocument()
    expect(screen.getByText("Transfer in")).toBeInTheDocument()
    expect(screen.getByText("Transfer returned")).toBeInTheDocument()
    expect(screen.queryByText("Stock correction")).not.toBeInTheDocument()
  })

  it("renders a near-midnight instant in Qatar shop time and opens each movement in its record sheet with source, entry and reason", async () => {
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

    cleanup()
    mockDependencies(
      json({
        rows: [
          movement("first"),
          movement("second", false, {
            product_name: "Second product",
            document_id: "document-2",
            document_number: "PUR-0002",
            journal_id: "journal-2",
            reason: "Restock",
          }),
        ],
        next_cursor: null,
        limit: 50,
      })
    )
    const user = userEvent.setup()
    renderWorkspace()

    // Nothing opens until a row is chosen; there is no side pane.
    await screen.findByText("PUR-0002")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByRole("complementary")).toBeNull()

    await user.click(
      screen.getByRole("button", {
        name: /Show stock history for Second product/,
      })
    )
    const sheet = await screen.findByRole("dialog", {
      name: "Second product · Quantity stock",
    })
    expect(
      within(sheet).getByRole("link", {
        name: "Open source document PUR-0002",
      })
    ).toHaveAttribute("href", "/documents/document-2")
    expect(within(sheet).getByText("Restock")).toBeInTheDocument()
    expect(within(sheet).getByText("journal-2")).not.toBeVisible()
    await user.click(
      within(sheet).getByRole("button", { name: "Technical details" })
    )
    expect(within(sheet).getByText("journal-2")).toBeVisible()
    expect(
      within(within(sheet).getByRole("region", { name: "Details" })).getByText(
        "Sale"
      )
    ).toBeInTheDocument()
    // Posted history is read-only: no save or edit action in the sheet.
    expect(
      within(sheet).queryByRole("button", { name: /save|edit/i })
    ).toBeNull()
  })

  it("searches the whole history on the server from a phone, keeps q in the URL and clears it", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    const first = movement("first")
    const second = movement("second", false, {
      product_name: "Second product",
      document_number: "PUR-0002",
    })
    mockDependencies(() => {
      const url = requestedUrls().at(-1) ?? ""
      const search = new URL(url, "http://local").searchParams.get("search")
      const rows =
        search === null
          ? [first]
          : search === "pur-0002"
            ? [second]
            : ([] as StockMovement[])
      return json({ rows, next_cursor: null, limit: 50 })
    })
    const user = userEvent.setup()
    const router = renderRoutedWorkspace("/stock-movements?view=sale")
    await screen.findByText("SALE-0001")
    // A row outside the first page is not loaded until the server finds it.
    expect(screen.queryByText("PUR-0002")).not.toBeInTheDocument()

    const searchButton = screen.queryByRole("button", {
      name: "Search stock history",
    })
    if (searchButton) await user.click(searchButton)
    const searchBox = screen.getByRole("textbox", {
      name: "Search stock history",
    })
    await user.type(searchBox, "pur-0002")
    expect(await screen.findByText("PUR-0002")).toBeInTheDocument()
    expect(screen.queryByText("SALE-0001")).not.toBeInTheDocument()
    expect(screen.getByText("1–1")).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        view: "sale",
        q: "pur-0002",
      })
    )
    // Search goes to the API with the view, settled once (not per letter).
    const searched = requestedUrls().filter((url) => url.includes("search="))
    expect(searched).toHaveLength(1)
    expect(searched[0]).toContain("event_kind=sale")
    expect(searched[0]).toContain("search=pur-0002")

    await user.clear(searchBox)
    await user.type(searchBox, "nothing like this")
    expect(
      await screen.findByText("No matching stock history")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Nothing matches this search. Try other words or clear it."
      )
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(await screen.findByText("SALE-0001")).toBeInTheDocument()
    expect(searchBox).toHaveValue("")
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ view: "sale" })
    )
  })

  it("opens with the URL's search and applies a device filter on top of it", async () => {
    mockDependencies(
      json({
        rows: [movement("first", false, { document_number: "PUR-0002" })],
        next_cursor: null,
        limit: 50,
      })
    )
    const user = userEvent.setup()
    renderRoutedWorkspace("/stock-movements?q=PUR-0002")
    expect(await screen.findByText("PUR-0002")).toBeInTheDocument()
    expect(
      screen.getByRole("textbox", { name: "Search stock history" })
    ).toHaveValue("PUR-0002")
    expect(requestedUrls().some((url) => url.includes("search=PUR-0002"))).toBe(
      true
    )

    await user.click(screen.getByRole("button", { name: "Filters" }))
    const filterPopover = screen.getByRole("dialog", { name: "Filters" })
    await user.type(
      within(filterPopover).getByRole("textbox", {
        name: "IMEI or serial number",
      }),
      "490154203237518"
    )
    await user.click(
      within(filterPopover).getByRole("button", { name: "Apply filters" })
    )
    await waitFor(() =>
      expect(
        requestedUrls().some(
          (url) =>
            url.includes("device_id=dev-7") && url.includes("search=PUR-0002")
        )
      ).toBe(true)
    )
    // Applied filters close the popover so the list is visible again.
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Filters" })).toBeNull()
    )
  })

  it("names a row's device by its IMEI from an exact lookup of the devices on screen", async () => {
    mockDependencies(
      json({
        rows: [movement("phone", false, { device_id: "dev-7" })],
        next_cursor: null,
        limit: 50,
      })
    )
    renderWorkspace()

    expect(
      await screen.findByText(/MOVE-Q · 490154203237518/)
    ).toBeInTheDocument()
    const lookups = requestedUrls().filter((url) =>
      url.includes("/api/devices")
    )
    // No capped full device list is read, only the ids shown.
    expect(lookups.some((url) => url.endsWith("/api/devices"))).toBe(false)
    expect(lookups.some((url) => url.includes("ids=dev-7"))).toBe(true)
  })
})
