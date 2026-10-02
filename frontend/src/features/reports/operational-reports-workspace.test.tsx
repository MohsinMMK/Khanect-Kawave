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
})
