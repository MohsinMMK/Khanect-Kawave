import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { setShopLocation } from "@/lib/shop-location"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import type { OperationalReport } from "@/lib/types"

import { OperationalReportsWorkspace } from "./operational-reports-workspace"
import { validateReportSearch } from "./report-search"

let role: "accountant" | "cashier" = "accountant"

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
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
  window.sessionStorage.clear()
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

/** The second page of the sales report: one more line, no further cursor. */
function reportPageTwo() {
  return {
    ...report(null),
    rows: [
      {
        ...report().rows[0],
        id: "line-2",
        document_id: "sale-2",
        item_name: "Second page item",
        net_sales: "60.00",
        margin: "20.00",
      },
    ],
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
  const devicesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/devices",
    component: () => null,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, documentRoute, devicesRoute]),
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

/** The names the table's Item column gives each row, in order. */
function itemNames() {
  return screen
    .getAllByRole("textbox", { name: "Item" })
    .map((input) => (input as HTMLInputElement).value)
}

/** Location and the balance side are filters of the open view. */
async function chooseFilter(user: User, field: string, option: string) {
  await user.click(screen.getByRole("button", { name: "Filter" }))
  await user.click(await screen.findByRole("menuitem", { name: field }))
  await user.click(await screen.findByRole("menuitemradio", { name: option }))
  await user.keyboard("{Escape}")
}

async function chooseReport(user: User, from: string, report: string) {
  await user.click(
    await screen.findByRole("button", { name: `Report: ${from}` })
  )
  await user.click(await screen.findByRole("menuitemradio", { name: report }))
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
  it("shows the report database, protected margin and Load more", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations"))
        return json([MAIN_LOCATION])
      if (input.includes("format=csv")) {
        return new Response("item_name,net_sales\nReport item,180.00\n")
      }
      if (input.includes("cursor=cursor-two")) return json(reportPageTwo())
      if (input.includes("/api/reports/operational/sales"))
        return json(report())
      return json([])
    })
    vi.stubGlobal("fetch", fetchMock)
    stubDownload()
    renderWorkspace()
    const user = userEvent.setup()

    expect(
      await screen.findByRole("button", { name: "Report: Sale lines" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Period: All dates" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Apply filters" })
    ).not.toBeInTheDocument()
    expect(
      await screen.findByRole("table", { name: "Sale lines" })
    ).toBeInTheDocument()
    expect(await screen.findByDisplayValue("Report item · Each")).toBeVisible()
    expect(screen.getByRole("button", { name: "List" })).toBeInTheDocument()
    expect(
      await screen.findByText("Historical category unavailable")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Margin" })).toBeInTheDocument()
    expect(screen.getByText("QAR 100.00")).toBeInTheDocument()
    // A result with more to load counts nothing and sums nothing.
    expect(screen.queryByText(/^Total of shown rows:/)).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Load more" }))
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("cursor=cursor-two"),
        expect.anything()
      )
    )
    expect(await screen.findByDisplayValue("Second page item")).toBeVisible()
    expect(itemNames()).toEqual(["Report item · Each", "Second page item"])
    // Everything is loaded, so the exact total shows and Load more is gone.
    expect(await screen.findByText(/^Total of shown rows:/)).toHaveTextContent(
      "Total of shown rows: QAR 240.00"
    )
    expect(
      screen.queryByRole("button", { name: "Load more" })
    ).not.toBeInTheDocument()

    // Books roles may open every report.
    await user.click(screen.getByRole("button", { name: "Report: Sale lines" }))
    expect(
      await screen.findByRole("menuitemradio", { name: "Activity log" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitemradio", { name: "Purchases" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")

    await exportCsv(user)
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("format=csv"),
        expect.anything()
      )
    )
  })

  it("links a row to its document and opens it from Open", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/locations")) return json([])
        return json(report(null))
      })
    )
    const router = renderWorkspace()
    const user = userEvent.setup()

    const link = await screen.findByRole("link", { name: "View document" })
    expect(link).toHaveAttribute("href", "/documents/sale-1")
    await user.click(
      screen.getByRole("button", { name: "Open Report item · Each, MAIN" })
    )
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/documents/sale-1")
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
    const user = userEvent.setup()
    renderWorkspace()

    // One page: the money total sits under the table and there is nothing
    // more to load.
    expect(await screen.findByText(/^Total of shown rows:/)).toBeInTheDocument()
    expect(screen.getAllByText("QAR 180.00")).toHaveLength(2)
    expect(
      screen.queryByRole("button", { name: "Load more" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Margin" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("QAR 100.00")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Report: Sale lines" }))
    expect(
      await screen.findByRole("menuitemradio", { name: "Returns" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitemradio", { name: "Activity log" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("menuitemradio", { name: "Purchases" })
    ).not.toBeInTheDocument()
    // Anyone may add up sales by hour; only the books see them by cashier.
    expect(
      screen.getByRole("menuitemradio", { name: "Sales by hour" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitemradio", { name: "Sales by cashier" })
    ).not.toBeInTheDocument()
  })

  it("adds up sales by hour on the server, all groups at once", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations")) return json([])
      return json({
        ...report(null),
        kind: "sales_by_hour",
        rows: [
          {
            id: "hour:9",
            label: "09:00",
            hour: 9,
            sales_count: 1,
            gross_sales: "20.00",
            net_sales: "16.00",
            cost: "6.00",
            margin: "10.00",
          },
          {
            id: "hour:13",
            label: "13:00",
            hour: 13,
            sales_count: 3,
            gross_sales: "60.00",
            net_sales: "48.00",
            cost: null,
            margin: null,
          },
        ],
      })
    })
    vi.stubGlobal("fetch", fetchMock)
    renderWorkspace("/?kind=sales_by_hour")

    expect(
      await screen.findByRole("table", { name: "Sales by hour" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("textbox", { name: "Hour" })
          .map((input) => (input as HTMLInputElement).value)
      ).toEqual(["09:00", "13:00"])
    )
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/reports/operational/sales_by_hour"),
      expect.anything()
    )
    // Every group came at once: the total shows and nothing more loads.
    expect(await screen.findByText(/^Total of shown rows:/)).toHaveTextContent(
      "Total of shown rows: QAR 64.00"
    )
    expect(
      screen.queryByRole("button", { name: "Load more" })
    ).not.toBeInTheDocument()
    // A group with an uncosted line shows no margin rather than a wrong one.
    expect(screen.getByText("QAR 10.00")).toBeInTheDocument()
    // A group is no document, so a row opens nothing.
    expect(
      screen.queryByRole("button", { name: /^Open 09:00/ })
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
      const total = await screen.findByText(/^Total of shown rows:/)
      expect(total).toHaveTextContent("Total of shown rows: KWD 1.250")
      expect(screen.getByText("Unavailable")).toBeInTheDocument()
    } finally {
      setShopLocation(null)
    }
  })

  it("asks the server for the chosen Location from the first page and exports that scope", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations"))
        return json([MAIN_LOCATION])
      if (input.includes("format=csv")) {
        return new Response("item_name,net_sales\nReport item,180.00\n")
      }
      if (input.includes("/api/reports/operational/sales")) {
        if (input.includes("location_id=loc-main")) {
          return json({
            ...report(null),
            rows: [
              {
                ...report(null).rows[0],
                id: "line-new-1",
                item_name: "Filtered shop item",
                net_sales: "90.00",
              },
            ],
          })
        }
        if (input.includes("cursor=cursor-two")) return json(reportPageTwo())
        return json(report())
      }
      return json([])
    })
    vi.stubGlobal("fetch", fetchMock)
    stubDownload()
    const salesRequests = () =>
      fetchMock.mock.calls
        .map(([input]) => String(input))
        .filter(
          (url) =>
            url.includes("/api/reports/operational/sales") &&
            !url.includes("format=csv")
        )
    const router = renderWorkspace()
    const user = userEvent.setup()

    expect(await screen.findByDisplayValue("Report item · Each")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Load more" }))
    expect(await screen.findByDisplayValue("Second page item")).toBeVisible()
    expect(salesRequests().at(-1)).toContain("cursor=cursor-two")

    await chooseFilter(user, "Location", "Current shop")
    expect(await screen.findByDisplayValue("Filtered shop item")).toBeVisible()
    expect(screen.queryByDisplayValue("Second page item")).toBeNull()
    const applied = salesRequests().at(-1)!
    expect(applied).toContain("location_id=loc-main")
    expect(applied).not.toContain("cursor=")
    expect(
      screen.getByRole("button", { name: "Location: Current shop" })
    ).toBeInTheDocument()
    // The Location belongs to the saved view, not to the link.
    expect(router.state.location.search).toEqual({})
    expect(
      window.localStorage.getItem("kawave.reports.sales.views.v1")
    ).toContain("loc-main")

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

  it("asks for the chosen period's dates from the shop's business date and keeps the preset relative in the URL", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations")) return json([])
      // The server's business date, not the device clock, anchors presets.
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-03-10"))
      return json(report(null))
    })
    vi.stubGlobal("fetch", fetchMock)
    const router = renderWorkspace()
    const user = userEvent.setup()

    await user.click(
      await screen.findByRole("button", { name: "Period: All dates" })
    )
    await user.click(await screen.findByRole("button", { name: "Last 7 days" }))
    expect(
      await screen.findByRole("button", { name: "Period: Last 7 days" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("from_date=2026-03-04&to_date=2026-03-10")
        )
      ).toBe(true)
    )
    expect(router.state.location.search).toEqual({ period: "last-7" })
  })

  it("narrows the loaded rows by search and sorts them, keeping the view in this browser", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/locations")) return json([])
        return json({
          ...report(null),
          rows: [
            {
              ...report().rows[0],
              id: "a",
              item_name: "Alpha",
              net_sales: "300.00",
            },
            {
              ...report().rows[0],
              id: "b",
              item_name: "Bravo",
              net_sales: "90.00",
            },
            {
              ...report().rows[0],
              id: "c",
              item_name: "Charlie",
              net_sales: "180.00",
            },
          ],
        })
      })
    )
    const router = renderWorkspace()
    const user = userEvent.setup()

    expect(await screen.findByDisplayValue("Alpha")).toBeVisible()
    expect(itemNames()).toEqual(["Alpha", "Bravo", "Charlie"])

    await user.click(screen.getByRole("button", { name: "Sort" }))
    await user.click(await screen.findByRole("menuitem", { name: "Net sales" }))
    expect(itemNames()).toEqual(["Bravo", "Charlie", "Alpha"])
    expect(
      window.localStorage.getItem("kawave.reports.sales.views.v1")
    ).toContain('"net"')

    await user.click(screen.getByRole("button", { name: "Search this report" }))
    await user.type(
      screen.getByRole("searchbox", { name: "Search this report" }),
      "brav"
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "brav" })
    )
    expect(itemNames()).toEqual(["Bravo"])
    // The toolbar no longer shows a shown-of-total count.
    expect(screen.queryByText("1 of 3")).not.toBeInTheDocument()
  })

  it("keeps each report's own views and shows the dues side as a Balance filter across Load more, exports and a failed retry", async () => {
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

    await chooseReport(user, "Sale lines", "Money owed")
    expect(await screen.findByDisplayValue("Customer balance")).toBeVisible()
    expect(router.state.location.search).toEqual({ kind: "dues" })
    expect(
      await screen.findByRole("table", { name: "Money owed" })
    ).toBeInTheDocument()
    expect(requests(false).at(-1)).toContain("entry_kind=receivable")

    await chooseFilter(user, "Balance", "You owe suppliers")
    expect(await screen.findByDisplayValue("Supplier balance")).toBeVisible()
    expect(requests(false).at(-1)).toContain("entry_kind=payable")
    expect(
      screen.getByRole("button", { name: "Balance: You owe suppliers" })
    ).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ kind: "dues" })
    // Each report keeps its own views.
    expect(
      window.localStorage.getItem("kawave.reports.dues.views.v1")
    ).toContain("payable")
    expect(
      window.localStorage.getItem("kawave.reports.sales.views.v1")
    ).toBeNull()

    await user.click(screen.getByRole("button", { name: "Load more" }))
    expect(await screen.findByDisplayValue("Supplier page two")).toBeVisible()
    expect(requests(false).at(-1)).toContain("cursor=dues-page-two")

    await exportCsv(user)
    await waitFor(() => expect(requests(true)).toHaveLength(1))
    expect(requests(true)[0]).toContain("entry_kind=payable")
    expect(requests(true)[0]).not.toMatch(/[?&](cursor|limit)=/)

    rejectReceivables = true
    await user.click(
      screen.getByRole("button", { name: "Balance: You owe suppliers" })
    )
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Customers owe you" })
    )
    await user.keyboard("{Escape}")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Service unavailable. Check connection and retry."
    )
    expect(screen.queryByDisplayValue("Supplier balance")).toBeNull()
    expect(screen.queryByText("Nothing in this period")).not.toBeInTheDocument()

    rejectReceivables = false
    const requestsBeforeRetry = fetchMock.mock.calls.length
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByDisplayValue("Customer balance")).toBeVisible()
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

    expect(await screen.findByDisplayValue(/Phone · 128GB/)).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Report: Stock age & expiry" })
    ).toBeInTheDocument()
    // The device opens as its sheet over the register (DEV-4).
    expect(screen.getByRole("link", { name: "View device" })).toHaveAttribute(
      "href",
      "/devices?device=device-1"
    )
    expect(screen.getByText("9 days")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Current cost" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("QAR 12.50")).not.toBeInTheDocument()
  })

  // The empty states themselves are covered in register-empty.test.tsx.
  it("clears the period and the view's filters from an empty filtered report", async () => {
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
      search: { period: "last-7" } as never,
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

  it("says when a report is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.includes("/api/inventory/locations")) return json([])
        return json({
          ...report(null),
          availability: "unavailable",
          definition: "Expiry is not recorded yet.",
          rows: [],
        })
      })
    )
    renderWorkspace()

    expect(
      await screen.findByRole("heading", { name: "Report unavailable" })
    ).toBeInTheDocument()
    expect(screen.getByText("Expiry is not recorded yet.")).toBeInTheDocument()
  })
})
