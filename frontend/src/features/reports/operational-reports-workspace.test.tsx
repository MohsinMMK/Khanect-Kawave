import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { setShopLocation } from "@/lib/shop-location"
import type { OperationalReport } from "@/lib/types"

import { OperationalReportsWorkspace } from "./operational-reports-workspace"
import { validateReportSearch } from "./report-search"

let role: "accountant" | "cashier" = "accountant"

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "reports", role },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

afterEach(() => {
  role = "accountant"
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function report(nextCursor: string | null = "cursor-two", includeBooks = true) {
  return {
    kind: "sales",
    definition:
      "Posted sale lines net of their proportional document discount.",
    availability: "available",
    unavailable_fields: [],
    filters: {
      from_date: null,
      to_date: null,
      location_id: null,
      entry_kind: null,
      limit: 50,
    },
    rows: [
      {
        id: "line-1",
        document_id: "sale-1",
        item_name: "Report item · Each",
        category_name: null,
        category_snapshot_source: "legacy_unknown",
        location_code: "MAIN",
        quantity: "2.0000",
        gross_sales: "200.00",
        net_sales: "180.00",
        ...(includeBooks ? { cost: "80.00", margin: "100.00" } : {}),
      },
    ],
    next_cursor: nextCursor,
  }
}

function duesReport(
  entryKind: "receivable" | "payable",
  pageTwo = false
): OperationalReport {
  return {
    kind: "dues",
    definition: "Current open balances from posted source documents.",
    availability: "available",
    unavailable_fields: [],
    filters: {
      from_date: null,
      to_date: null,
      location_id: null,
      entry_kind: entryKind,
      limit: 50,
    },
    rows: [
      {
        id: `${entryKind}-${pageTwo ? "two" : "one"}`,
        document_id: `${entryKind}-document`,
        party_name:
          entryKind === "payable"
            ? pageTwo
              ? "Supplier page two"
              : "Supplier balance"
            : "Customer balance",
        entry_kind: entryKind,
        due_status: "overdue",
        due_on: "2026-10-01",
        open_amount: "125.01",
      },
    ],
    next_cursor: pageTwo ? null : "dues-page-two",
  }
}

function ReportsUnderTest() {
  const search = rootRoute.useSearch()
  const navigate = useNavigate()
  return (
    <OperationalReportsWorkspace
      search={search}
      onSearchChange={(patch) =>
        void navigate({
          to: ".",
          // The test router has no typed routes; merge like `/reports` does.
          search: { ...search, ...patch } as never,
        })
      }
    />
  )
}

let client: QueryClient
const rootRoute = createRootRoute({
  validateSearch: validateReportSearch,
  component: () => (
    <QueryClientProvider client={client}>
      <SidebarProvider>
        <ReportsUnderTest />
      </SidebarProvider>
    </QueryClientProvider>
  ),
})

/** The workspace under a router whose search is `/reports`'s. */
function renderWorkspace(url = "/") {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => null,
  })
  const documentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/documents/$documentId",
    component: () => null,
  })
  const deviceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/devices/$deviceId",
    component: () => null,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, documentRoute, deviceRoute]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  render(<RouterProvider router={router} />)
  return router
}

const MAIN_LOCATION = {
  id: "loc-main",
  code: "MAIN",
  name: "Current shop",
  is_active: true,
  is_current: true,
  can_be_current: true,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
}

type User = ReturnType<typeof userEvent.setup>

async function exportCsv(user: User) {
  await user.click(screen.getByRole("button", { name: "More report actions" }))
  // Download opens CSV, Excel and PDF beside it.
  const download = await screen.findByRole("menuitem", { name: "Download" })
  download.focus()
  await user.keyboard("{ArrowRight}")
  await user.click(await screen.findByRole("menuitem", { name: "CSV" }))
}

/** Location, the balance side and exact dates live in Filters. */
async function chooseFilter(user: User, field: string, option: string) {
  if (!screen.queryByRole("dialog", { name: "Filters" })) {
    await user.click(screen.getByRole("button", { name: /^Filters/ }))
    await screen.findByRole("dialog", { name: "Filters" })
  }
  // A few choices are chips in a group named by the filter; more are a list.
  const chips = screen.queryByRole("group", { name: field })
  if (chips) {
    await user.click(within(chips).getByRole("button", { name: option }))
  } else {
    await user.click(screen.getByRole("combobox", { name: field }))
    await user.click(await screen.findByRole("option", { name: option }))
  }
  await user.keyboard("{Escape}")
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Filters" })).toBeNull()
  )
}

function stubDownload() {
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn(() => "blob:report"),
    revokeObjectURL: vi.fn(),
  })
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
}

describe("OperationalReportsWorkspace", () => {
  it("shows the report header, protected margin and opaque pagination", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations"))
        return json([MAIN_LOCATION])
      if (input.includes("format=csv")) {
        return new Response("item_name,net_sales\nReport item,180.00\n")
      }
      if (input.includes("cursor=cursor-two")) return json(report(null))
      if (input.includes("/api/reports/operational/sales"))
        return json(report())
      return json([])
    })
    vi.stubGlobal("fetch", fetchMock)
    stubDownload()
    renderWorkspace()
    const user = userEvent.setup()

    expect(
      await screen.findByRole("tab", { name: "Sales by item" })
    ).toHaveAttribute("aria-selected", "true")
    expect(
      screen.getByRole("tab", { name: "Activity log" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Period: All dates" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Apply filters" })
    ).not.toBeInTheDocument()

    expect(
      await screen.findByText("Historical category unavailable")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "About this report" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("QAR 100.00")).toBeInTheDocument()
    // A paged result counts its page instead of summing a partial total.
    expect(screen.getByText("1–1")).toBeInTheDocument()
    expect(screen.queryByText(/^Total:/)).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Next page" }))
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("cursor=cursor-two"),
        expect.anything()
      )
    )
    await user.click(
      await screen.findByRole("button", { name: "Previous page" })
    )
    await exportCsv(user)
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("format=csv"),
        expect.anything()
      )
    )
  })

  it("totals a single page and never renders protected margin for a cashier", async () => {
    role = "cashier"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/locations")) return json([])
        return json(report(null, false))
      })
    )
    renderWorkspace()

    // One page: the money total sits under the table and the pager has
    // nowhere to go.
    expect(await screen.findByText(/^Total:/)).toBeInTheDocument()
    expect(screen.getAllByText("QAR 180.00")).toHaveLength(2)
    expect(screen.getByRole("button", { name: "Next page" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(
      screen.queryByRole("button", { name: "Margin column options" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("QAR 100.00")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("tab", { name: "Activity log" })
    ).not.toBeInTheDocument()
  })

  it("totals a KWD page when a row has no amount", async () => {
    setShopLocation({
      country_code: "KW",
      time_zone: "Asia/Kuwait",
      base_currency: "KWD",
      money_scale: 3,
    })
    const page = report(null)
    const [line] = page.rows
    const { net_sales: _missing, ...withoutAmount } = line
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/locations")) return json([])
        return json({
          ...page,
          rows: [
            { ...line, net_sales: "1.250" },
            { ...withoutAmount, id: "line-2" },
          ],
        })
      })
    )
    try {
      renderWorkspace()
      const total = await screen.findByText(/^Total:/)
      expect(total).toHaveTextContent("Total: KWD 1.250")
    } finally {
      setShopLocation(null)
    }
  })

  it("updates results and the URL as soon as a filter changes, from the first page, and exports that scope", async () => {
    const oldPageOne = () => ({
      ...report(),
      rows: [
        {
          ...report().rows[0],
          id: "line-old-1",
          document_id: "sale-old-1",
          item_name: "Old scope item",
        },
      ],
    })
    const oldPageTwo = () => ({
      ...report(null),
      rows: [
        {
          ...report(null).rows[0],
          id: "line-old-2",
          document_id: "sale-old-2",
          item_name: "Old scope item page two",
        },
      ],
    })
    const filtered = () => ({
      ...report(null),
      filters: {
        from_date: null,
        to_date: null,
        location_id: "loc-main",
        entry_kind: null,
        limit: 50,
      },
      rows: [
        {
          ...report(null).rows[0],
          id: "line-new-1",
          document_id: "sale-new-1",
          item_name: "Filtered shop item",
          net_sales: "90.00",
        },
      ],
    })
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations"))
        return json([MAIN_LOCATION])
      if (input.includes("format=csv")) {
        return new Response("item_name,net_sales\nReport item,180.00\n")
      }
      if (input.includes("/api/reports/operational/sales")) {
        if (input.includes("location_id=loc-main")) return json(filtered())
        if (input.includes("cursor=cursor-two")) return json(oldPageTwo())
        return json(oldPageOne())
      }
      return json([])
    })
    vi.stubGlobal("fetch", fetchMock)
    stubDownload()
    const salesRenders = () =>
      fetchMock.mock.calls
        .map(([input]) => String(input))
        .filter(
          (url) =>
            url.includes("/api/reports/operational/sales") &&
            !url.includes("format=csv")
        )
    const router = renderWorkspace()
    const user = userEvent.setup()

    expect(await screen.findByText("Old scope item")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Next page" }))
    expect(
      await screen.findByText("Old scope item page two")
    ).toBeInTheDocument()
    expect(salesRenders().at(-1)).toContain("cursor=cursor-two")

    await chooseFilter(user, "Location", "Current shop")
    expect(await screen.findByText("Filtered shop item")).toBeInTheDocument()
    expect(
      screen.queryByText("Old scope item page two")
    ).not.toBeInTheDocument()
    const appliedRender = salesRenders().at(-1)!
    expect(appliedRender).toContain("location_id=loc-main")
    expect(appliedRender).not.toContain("cursor=")
    expect(
      screen.getByRole("button", { name: /^Clear location filter/ })
    ).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ location: "loc-main" })

    await exportCsv(user)
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("format=csv")
        )
      ).toBe(true)
    )
    const csv = fetchMock.mock.calls
      .map(([input]) => String(input))
      .filter((input) => input.includes("format=csv"))
      .at(-1)!
    expect(csv).toContain("location_id=loc-main")
    expect(csv).not.toContain("cursor=")
    expect(csv).not.toMatch(/[?&]limit=/)
  })

  it("asks for the chosen period's Qatar dates", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations")) return json([])
      return json(report(null))
    })
    vi.stubGlobal("fetch", fetchMock)
    const router = renderWorkspace()
    const user = userEvent.setup()

    await user.click(
      await screen.findByRole("button", { name: "Period: All dates" })
    )
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Last 7 days" })
    )
    expect(
      await screen.findByRole("button", { name: "Period: Last 7 days" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(String(fetchMock.mock.calls.at(-1)?.[0])).toMatch(
        /from_date=\d{4}-\d{2}-\d{2}&to_date=\d{4}-\d{2}-\d{2}/
      )
    )
    // The preset stays relative in the URL.
    expect(router.state.location.search).toEqual({ period: "last-7" })
  })

  it("keeps the dues side in the URL across paging, exports and a failed retry", async () => {
    let rejectReceivables = false
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations")) return json([])
      if (input.includes("format=csv")) {
        return new Response("party_name,open_amount\nBalance,125.01\n")
      }
      if (input.includes("/api/reports/operational/dues")) {
        const entryKind = input.includes("entry_kind=payable")
          ? "payable"
          : "receivable"
        if (entryKind === "receivable" && rejectReceivables) {
          return json(
            {
              error: { code: "internal", message: "Money owed unavailable" },
            },
            503
          )
        }
        return json(
          duesReport(entryKind, input.includes("cursor=dues-page-two"))
        )
      }
      return json(report(null))
    })
    vi.stubGlobal("fetch", fetchMock)
    stubDownload()
    const requests = (csv: boolean) =>
      fetchMock.mock.calls
        .map(([input]) => input)
        .filter(
          (input) =>
            input.includes("/api/reports/operational/dues") &&
            input.includes("format=csv") === csv
        )
    const user = userEvent.setup()
    const router = renderWorkspace()

    await user.click(await screen.findByRole("tab", { name: "Money owed" }))
    expect(await screen.findByText("Customer balance")).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ kind: "dues" })
    await chooseFilter(user, "Balance", "You owe suppliers")
    expect(await screen.findByText("Supplier balance")).toBeInTheDocument()
    expect(requests(false).at(-1)).toContain("entry_kind=payable")
    expect(router.state.location.search).toEqual({
      kind: "dues",
      balance: "payable",
    })

    await user.click(screen.getByRole("button", { name: "Next page" }))
    expect(await screen.findByText("Supplier page two")).toBeInTheDocument()
    expect(requests(false).at(-1)).toContain("cursor=dues-page-two")

    await exportCsv(user)
    await waitFor(() => expect(requests(true)).toHaveLength(1))
    expect(requests(true)[0]).toContain("entry_kind=payable")
    expect(requests(true)[0]).not.toMatch(/[?&](cursor|limit)=/)

    rejectReceivables = true
    await user.click(
      screen.getByRole("button", { name: /^Clear balance filter/ })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Service unavailable. Check connection and retry."
    )
    expect(screen.queryByText("Supplier balance")).not.toBeInTheDocument()
    expect(screen.queryByText("Nothing in this period")).not.toBeInTheDocument()

    rejectReceivables = false
    const requestsBeforeRetry = fetchMock.mock.calls.length
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Customer balance")).toBeInTheDocument()
    expect(fetchMock.mock.calls.slice(requestsBeforeRetry)).toEqual([
      [expect.stringContaining("entry_kind=receivable"), expect.anything()],
    ])
    expect(requests(false).at(-1)).not.toContain("cursor=")
  })

  it("opens a report from the URL and never renders protected cost for a cashier on stock age", async () => {
    role = "cashier"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/locations")) return json([])
        if (input.includes("/api/reports/operational/stock_age"))
          return json({
            kind: "stock_age",
            definition: "Serial-tracked devices by age.",
            availability: "available",
            unavailable_fields: ["expiry"],
            filters: {
              from_date: null,
              to_date: null,
              location_id: null,
              entry_kind: null,
              limit: 50,
            },
            rows: [
              {
                id: "device-1",
                device_id: "device-1",
                product_name: "Phone",
                variant_name: "128GB",
                location_code: "MAIN",
                age_days: 9,
                current_cost: "12.50",
              },
            ],
            next_cursor: null,
          })
        return json(report(null, false))
      })
    )
    renderWorkspace("/?kind=stock_age")

    expect(await screen.findByText(/Phone · 128GB/)).toBeInTheDocument()
    expect(
      screen.getByRole("tab", { name: "Stock age & expiry" })
    ).toHaveAttribute("aria-selected", "true")
    expect(
      screen.queryByRole("button", { name: "Current cost column options" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("QAR 12.50")).not.toBeInTheDocument()
  })

  // The empty states themselves are covered in register-empty.test.tsx.
  it("clears the URL filters from an empty filtered report", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/api/inventory/locations"))
          return json([MAIN_LOCATION])
        return json({ ...report(null), rows: [] })
      })
    )
    const user = userEvent.setup()
    const router = renderWorkspace("/")

    await router.navigate({
      to: "/",
      search: { location: "loc-main" } as never,
    })
    expect(
      await screen.findByRole("heading", {
        name: "Nothing matches these filters",
      })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(
      await screen.findByRole("heading", { name: "No sale lines yet" })
    ).toBeInTheDocument()
    expect(router.state.location.search).toEqual({})
  })
})
