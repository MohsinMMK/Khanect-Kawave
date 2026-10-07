import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"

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
    await user.click(screen.getByRole("combobox", { name: "Stock location" }))
    await user.click(
      await screen.findByRole("option", { name: "MAIN · Current shop" })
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
