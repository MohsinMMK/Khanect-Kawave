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

import { SidebarProvider } from "@/components/ui/sidebar"
import type { OperationalReport } from "@/lib/types"

import { OperationalReportsWorkspace } from "./operational-reports-workspace"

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

function renderWorkspace() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <SidebarProvider>
          <OperationalReportsWorkspace />
        </SidebarProvider>
      </QueryClientProvider>
    ),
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
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("OperationalReportsWorkspace", () => {
  it("shows source definitions, protected margin, and opaque pagination", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations")) {
        return json([
          {
            id: "loc-main",
            code: "MAIN",
            name: "Current shop",
            is_active: true,
            is_current: true,
            can_be_current: true,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ])
      }
      if (input.includes("cursor=cursor-two")) return json(report(null))
      if (input.includes("format=csv")) {
        return new Response("item_name,net_sales\nReport item,180.00\n")
      }
      if (input.includes("/api/reports/operational/sales"))
        return json(report())
      return json([])
    })
    vi.stubGlobal("fetch", fetchMock)
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:report"),
      revokeObjectURL: vi.fn(),
    })
    renderWorkspace()

    await userEvent.click(
      await screen.findByRole("button", { name: "About this report" })
    )
    expect(
      await screen.findAllByText(
        "Posted sale lines net of their proportional document discount."
      )
    ).toHaveLength(1)
    expect(
      screen.getByText("Historical category unavailable")
    ).toBeInTheDocument()
    expect(screen.getByText("QAR 100.00")).toBeInTheDocument()

    await userEvent.click(screen.getByRole("button", { name: "Next" }))
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("cursor=cursor-two"),
        expect.anything()
      )
    )
    await userEvent.click(screen.getByRole("button", { name: "Export CSV" }))
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("format=csv"),
        expect.anything()
      )
    )
  })

  it("never renders protected margin for a cashier", async () => {
    role = "cashier"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/locations")) return json([])
        return json(report(null, false))
      })
    )
    renderWorkspace()

    expect(await screen.findByText("QAR 180.00")).toBeInTheDocument()
    expect(
      screen.queryByRole("columnheader", { name: "Margin" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("QAR 100.00")).not.toBeInTheDocument()
  })

  it("exports applied filters only; Apply resets cursor and scopes export", async () => {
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
      if (input.endsWith("/api/inventory/locations")) {
        return json([
          {
            id: "loc-main",
            code: "MAIN",
            name: "Current shop",
            is_active: true,
            is_current: true,
            can_be_current: true,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ])
      }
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
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:report"),
      revokeObjectURL: vi.fn(),
    })
    const salesRenders = () =>
      fetchMock.mock.calls
        .map(([input]) => String(input))
        .filter(
          (url) =>
            url.includes("/api/reports/operational/sales") &&
            !url.includes("format=csv")
        )
    renderWorkspace()
    const user = userEvent.setup()

    expect(await screen.findByText("Old scope item")).toBeInTheDocument()
    const scopeNote = await screen.findByText(/Export CSV uses applied filters/)
    expect(scopeNote).toBeInTheDocument()
    expect(scopeNote).toHaveAttribute("id", "operational-export-scope")
    expect(screen.getByRole("button", { name: "Export CSV" })).toHaveAttribute(
      "aria-describedby",
      "operational-export-scope"
    )

    // Move to page two so cursor state is non-empty before Apply.
    await user.click(screen.getByRole("button", { name: "Next" }))
    expect(
      await screen.findByText("Old scope item page two")
    ).toBeInTheDocument()
    expect(salesRenders().at(-1)).toContain("cursor=cursor-two")

    // Capture render traffic BEFORE the awaited draft edit.
    const renderCountBeforeEdit = salesRenders().length

    // Draft a location change without applying: render/export keep old scope.
    await user.click(screen.getByRole("combobox", { name: "Location" }))
    await user.click(
      await screen.findByRole("option", { name: "Current shop" })
    )
    // Old-scope rows stay on screen; the draft triggers no render request.
    expect(
      await screen.findByText("Old scope item page two")
    ).toBeInTheDocument()
    expect(screen.queryByText("Filtered shop item")).not.toBeInTheDocument()
    await waitFor(() =>
      expect(salesRenders().length).toBe(renderCountBeforeEdit)
    )
    expect(
      salesRenders().every((url) => !url.includes("location_id=loc-main"))
    ).toBe(true)
    await user.click(screen.getByRole("button", { name: "Export CSV" }))
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("format=csv"),
        expect.anything()
      )
    )
    const draftCsv = fetchMock.mock.calls
      .map(([input]) => String(input))
      .filter((input) => input.includes("format=csv"))
      .at(-1)!
    expect(draftCsv).not.toContain("location_id=")
    expect(draftCsv).not.toContain("cursor=")
    expect(draftCsv).not.toMatch(/[?&]limit=/)

    // Apply: cursor resets and both render + export carry the new scope.
    await user.click(screen.getByRole("button", { name: "Apply filters" }))
    expect(await screen.findByText("Filtered shop item")).toBeInTheDocument()
    expect(
      screen.queryByText("Old scope item page two")
    ).not.toBeInTheDocument()
    await waitFor(() =>
      expect(
        salesRenders().some((url) => url.includes("location_id=loc-main"))
      ).toBe(true)
    )
    const appliedRender = salesRenders().at(-1)!
    expect(appliedRender).toContain("location_id=loc-main")
    expect(appliedRender).not.toContain("cursor=")
    await user.click(screen.getByRole("button", { name: "Export CSV" }))
    await waitFor(() => {
      const csvCalls = fetchMock.mock.calls
        .map(([input]) => String(input))
        .filter(
          (input) =>
            input.includes("format=csv") &&
            input.includes("location_id=loc-main")
        )
      expect(csvCalls.length).toBeGreaterThan(0)
    })
    const appliedCsv = fetchMock.mock.calls
      .map(([input]) => String(input))
      .filter((input) => input.includes("format=csv"))
      .at(-1)!
    expect(appliedCsv).toContain("location_id=loc-main")
    expect(appliedCsv).not.toContain("cursor=")
    expect(appliedCsv).not.toMatch(/[?&]limit=/)
  })

  it("labels applied dues across draft edits, paging and full filtered exports", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations")) return json([])
      if (input.includes("format=csv")) {
        return new Response("party_name,open_amount\nBalance,125.01\n")
      }
      if (input.includes("/api/reports/operational/dues")) {
        return json(
          duesReport(
            input.includes("entry_kind=payable") ? "payable" : "receivable",
            input.includes("cursor=dues-page-two")
          )
        )
      }
      return json(report(null))
    })
    vi.stubGlobal("fetch", fetchMock)
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:dues"),
      revokeObjectURL: vi.fn(),
    })
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
    const requests = (csv: boolean) =>
      fetchMock.mock.calls
        .map(([input]) => input)
        .filter(
          (input) =>
            input.includes("/api/reports/operational/dues") &&
            input.includes("format=csv") === csv
        )
    const user = userEvent.setup()
    renderWorkspace()

    await user.click(await screen.findByRole("combobox", { name: "Report" }))
    await user.click(await screen.findByRole("option", { name: "Money owed" }))
    expect(await screen.findByText("Customer balance")).toBeInTheDocument()
    await user.click(screen.getByRole("combobox", { name: "Balance" }))
    await user.click(
      await screen.findByRole("option", { name: "You owe suppliers" })
    )
    await user.click(screen.getByRole("button", { name: "Apply filters" }))
    expect(await screen.findByText("Supplier balance")).toBeInTheDocument()
    expect(
      within(
        screen.getByRole("region", { name: "Operational report results" })
      ).getByText(/You owe suppliers · All dates · All locations/)
    ).toBeInTheDocument()
    expect(requests(false).at(-1)).toContain("entry_kind=payable")

    await user.click(screen.getByRole("button", { name: "Next" }))
    expect(await screen.findByText("Supplier page two")).toBeInTheDocument()
    expect(requests(false).at(-1)).toContain("cursor=dues-page-two")
    const rendersBeforeDraft = requests(false).length
    await user.click(screen.getByRole("combobox", { name: "Balance" }))
    await user.click(
      await screen.findByRole("option", { name: "Customers owe you" })
    )
    expect(screen.getByRole("combobox", { name: "Balance" })).toHaveTextContent(
      "Customers owe you"
    )
    const results = within(
      screen.getByRole("region", { name: "Operational report results" })
    )
    expect(results.getByText(/You owe suppliers/)).toBeInTheDocument()
    expect(results.queryByText(/Customers owe you/)).not.toBeInTheDocument()
    expect(results.getByText("Supplier page two")).toBeInTheDocument()
    expect(requests(false)).toHaveLength(rendersBeforeDraft)

    await user.click(screen.getByRole("button", { name: "Export CSV" }))
    await waitFor(() => expect(requests(true)).toHaveLength(1))
    expect(requests(true)[0]).toContain("entry_kind=payable")
    expect(requests(true)[0]).not.toMatch(/[?&](cursor|limit)=/)
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled()
    )

    await user.click(screen.getByRole("button", { name: "Apply filters" }))
    expect(await screen.findByText("Customer balance")).toBeInTheDocument()
    const appliedResults = within(
      screen.getByRole("region", { name: "Operational report results" })
    )
    expect(appliedResults.getByText(/Customers owe you/)).toBeInTheDocument()
    expect(
      appliedResults.queryByText(/You owe suppliers/)
    ).not.toBeInTheDocument()
    await waitFor(() =>
      expect(requests(false).at(-1)).toContain("entry_kind=receivable")
    )
    expect(requests(false).at(-1)).not.toContain("cursor=")
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Export CSV" }))
    await waitFor(() => expect(requests(true)).toHaveLength(2))
    expect(requests(true)[1]).toContain("entry_kind=receivable")
    expect(requests(true)[1]).not.toMatch(/[?&](cursor|limit)=/)
  })

  it("shows a failed dues Apply as an error and retries the applied account side", async () => {
    let rejectReceivables = false
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/api/inventory/locations")) return json([])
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
        return json(duesReport(entryKind))
      }
      return json(report(null))
    })
    vi.stubGlobal("fetch", fetchMock)
    renderWorkspace()
    const user = userEvent.setup()

    await user.click(await screen.findByRole("combobox", { name: "Report" }))
    await user.click(await screen.findByRole("option", { name: "Money owed" }))
    expect(await screen.findByText("Customer balance")).toBeInTheDocument()
    await user.click(screen.getByRole("combobox", { name: "Balance" }))
    await user.click(
      await screen.findByRole("option", { name: "You owe suppliers" })
    )
    await user.click(screen.getByRole("button", { name: "Apply filters" }))
    expect(await screen.findByText("Supplier balance")).toBeInTheDocument()
    rejectReceivables = true
    await user.click(screen.getByRole("combobox", { name: "Balance" }))
    await user.click(
      await screen.findByRole("option", { name: "Customers owe you" })
    )
    await user.click(screen.getByRole("button", { name: "Apply filters" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Service unavailable. Check connection and retry."
    )
    expect(
      screen.queryByRole("region", { name: "Operational report results" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("No matching records")).not.toBeInTheDocument()
    expect(screen.queryByText("QAR 0.00")).not.toBeInTheDocument()

    rejectReceivables = false
    const requestsBeforeRetry = fetchMock.mock.calls.length
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Customer balance")).toBeInTheDocument()
    expect(
      within(
        screen.getByRole("region", { name: "Operational report results" })
      ).getByText(/Customers owe you/)
    ).toBeInTheDocument()
    expect(fetchMock.mock.calls.slice(requestsBeforeRetry)).toEqual([
      [expect.stringContaining("entry_kind=receivable"), expect.anything()],
    ])
  })

  it("never renders protected cost for a cashier on stock age", async () => {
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
    renderWorkspace()
    const user = userEvent.setup()

    expect(await screen.findByText("Report item · Each")).toBeInTheDocument()
    expect(
      screen.getByRole("columnheader", { name: "Document" })
    ).toBeInTheDocument()
    expect(screen.getByRole("cell", { name: "2" })).toBeInTheDocument()
    await user.click(screen.getByRole("combobox", { name: "Report" }))
    await user.click(
      await screen.findByRole("option", { name: "Stock age & expiry" })
    )
    expect(await screen.findByText(/Phone · 128GB/)).toBeInTheDocument()
    expect(
      screen.queryByRole("columnheader", { name: "Current cost" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("QAR 12.50")).not.toBeInTheDocument()
  })
})
