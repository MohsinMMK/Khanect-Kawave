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

import type { AuthUser } from "@/lib/types"
import { AdjustmentsWorkspace } from "./adjustments-workspace"

const authMock = vi.hoisted(() => ({
  user: { id: "u1", username: "owner", role: "owner" } as AuthUser,
}))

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
  SidebarTrigger: () => <button aria-label="Toggle Sidebar" />,
}))

afterEach(() => {
  authMock.user = { id: "u1", username: "owner", role: "owner" }
  vi.unstubAllGlobals()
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
    path: "/adjustments",
    component: () => (
      <QueryClientProvider client={queryClient}>
        <AdjustmentsWorkspace />
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: createMemoryHistory({ initialEntries: ["/adjustments"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("AdjustmentsWorkspace", () => {
  it("non-owners see a restriction without calling the API", async () => {
    authMock.user = { id: "u3", username: "till", role: "cashier" }
    const fetchMock = vi.fn(async () => json([]))
    vi.stubGlobal("fetch", fetchMock)
    renderWorkspace()
    expect(
      await screen.findByText(/Only the owner may post/)
    ).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("posts a reasoned adjustment with period, location, and lines", async () => {
    const posts: { body: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (
          input.endsWith("/api/inventory/adjustments") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return json([])
        }
        if (input.endsWith("/api/variants"))
          return json([
            {
              id: "variant-q",
              name: "Cable",
              sku: "CAB",
              is_active: true,
              tracking_mode: "quantity",
            },
            {
              id: "variant-r",
              name: "Charger",
              sku: "CHG",
              is_active: true,
              tracking_mode: "quantity",
            },
          ])
        if (input.endsWith("/api/periods/open")) {
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        }
        if (input.endsWith("/api/inventory/locations")) {
          return json([
            { id: "loc-main", code: "MAIN", name: "Current shop" },
            { id: "loc_transit", code: "TRANSIT-1", name: "In transit" },
            { id: "user-transit", code: "TRANSIT", name: "User warehouse" },
          ])
        }
        if (
          input.endsWith("/api/inventory/adjustments") &&
          init?.method === "POST"
        ) {
          posts.push({ body: (init?.body as string) ?? "" })
          return json(
            {
              id: "adj-1",
              location_id: "loc-main",
              reason_code: "damage",
              note: "two broken units",
              document_id: "doc-1",
              journal_id: "j-1",
              lines: [
                {
                  variant_id: "variant-q",
                  device_id: null,
                  quantity_change: "-2.0000",
                  unit_cost: "5.00",
                  value_amount: "-10.00",
                },
              ],
            },
            201
          )
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("No adjustments yet")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Post adjustment" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "New adjustment" }))

    // In-transit locations are never offered as adjustment locations.
    await user.click(screen.getByRole("combobox", { name: /Location/ }))
    await waitFor(() => {
      expect(screen.queryByRole("option", { name: /TRANSIT-1/ })).toBeNull()
      expect(
        screen.getByRole("option", { name: /User warehouse/ })
      ).toBeInTheDocument()
    })
    await user.keyboard("{Escape}")
    await user.click(screen.getByRole("combobox", { name: "Period" }))
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("combobox", { name: "Reason" }))
    await user.click(await screen.findByRole("option", { name: "Damage" }))

    await user.click(screen.getAllByRole("combobox", { name: "Item" })[0])
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
    await user.type(
      screen.getByLabelText("Note (optional)"),
      "two broken units"
    )
    await user.click(screen.getByRole("button", { name: "Review adjustment" }))
    expect(posts).toHaveLength(0)
    expect(screen.getByText("Posting is permanent")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Post adjustment" }))

    await waitFor(() => expect(posts).toHaveLength(1))
    const body = JSON.parse(posts[0].body)
    expect(body).toMatchObject({
      period_id: "period-1",
      reason_code: "damage",
      note: "two broken units",
    })
    expect(body.lines).toHaveLength(1)
    expect(body.lines[0]).toMatchObject({
      variant_id: "variant-q",
      quantity_change: "-2",
    })
    expect(typeof body.idempotency_key).toBe("string")
  })

  it("rejects a partially completed row without sending any request", async () => {
    const posts: { body: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (
          input.endsWith("/api/inventory/adjustments") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return json([])
        }
        if (input.endsWith("/api/variants"))
          return json([
            {
              id: "variant-q",
              name: "Cable",
              sku: "CAB",
              is_active: true,
              tracking_mode: "quantity",
            },
            {
              id: "variant-r",
              name: "Charger",
              sku: "CHG",
              is_active: true,
              tracking_mode: "quantity",
            },
          ])
        if (input.endsWith("/api/periods/open")) {
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        }
        if (input.endsWith("/api/inventory/locations")) {
          return json([{ id: "loc-main", code: "MAIN", name: "Current shop" }])
        }
        if (
          input.endsWith("/api/inventory/adjustments") &&
          init?.method === "POST"
        ) {
          posts.push({ body: (init?.body as string) ?? "" })
          return json({}, 201)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("No adjustments yet")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Post adjustment" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "New adjustment" }))
    await user.click(screen.getByRole("combobox", { name: "Period" }))
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getAllByRole("combobox", { name: "Item" })[0])
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
    await user.click(screen.getByRole("button", { name: "Add another line" }))
    // Second row names a variant but no quantity: the whole submission
    // must fail loudly instead of silently posting only the first row.
    await user.click(screen.getAllByRole("combobox", { name: "Item" })[1])
    await user.click(
      await screen.findByRole("option", { name: "Charger · CHG" })
    )
    await user.click(screen.getByRole("button", { name: "Review adjustment" }))
    expect(await screen.findByText(/Row 2 is incomplete/)).toBeInTheDocument()
    expect(posts).toHaveLength(0)
  })

  it("posts explicit shortage-lot allocations with the adjustment", async () => {
    const posts: { body: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (
          input.endsWith("/api/inventory/adjustments") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return json([])
        }
        if (input.endsWith("/api/variants"))
          return json([
            {
              id: "variant-q",
              name: "Cable",
              sku: "CAB",
              is_active: true,
              tracking_mode: "quantity",
            },
            {
              id: "variant-r",
              name: "Charger",
              sku: "CHG",
              is_active: true,
              tracking_mode: "quantity",
            },
          ])
        if (input.endsWith("/api/periods/open")) {
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        }
        if (input.endsWith("/api/inventory/locations")) {
          return json([{ id: "loc-main", code: "MAIN", name: "Current shop" }])
        }
        if (input.includes("/lot-balances")) {
          return json([
            {
              lot_id: "lot-b",
              supplier_id: "sup-1",
              supplier_lot_code: "B-77",
              expiry_date: "2030-01-01",
              location_id: "loc-main",
              in_transit: false,
              quantity: "6.0000",
              sellable: true,
              quarantined: false,
              expired: false,
            },
          ])
        }
        if (
          input.endsWith("/api/inventory/adjustments") &&
          init?.method === "POST"
        ) {
          posts.push({ body: (init?.body as string) ?? "" })
          return json(
            {
              id: "adj-1",
              location_id: "loc-main",
              reason_code: "damage",
              note: "",
              document_id: "doc-1",
              journal_id: "j-1",
              lines: [],
            },
            201
          )
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("No adjustments yet")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Post adjustment" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "New adjustment" }))
    await user.click(screen.getByRole("combobox", { name: "Period" }))
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getAllByRole("combobox", { name: "Item" })[0])
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 1"), "-4")
    await user.click(screen.getByText("Advanced stock details"))
    await user.click(screen.getByRole("button", { name: "Add lot allocation" }))
    await user.selectOptions(
      await screen.findByLabelText("Shortage row 1 lot 1"),
      "lot-b"
    )
    await user.type(screen.getByLabelText("Shortage row 1 quantity 1"), "4")
    await user.click(screen.getByRole("button", { name: "Review adjustment" }))
    await user.click(screen.getByRole("button", { name: "Post adjustment" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    const body = JSON.parse(posts[0].body)
    expect(body.lines[0]).toMatchObject({
      variant_id: "variant-q",
      quantity_change: "-4",
      shortage_lots: [{ lot_id: "lot-b", quantity: "4" }],
    })
  })

  it("retry after a lost response reuses the idempotency key", async () => {
    const attempts: string[] = []
    let failNext = true
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (
          input.endsWith("/api/inventory/adjustments") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return json([])
        }
        if (input.endsWith("/api/variants"))
          return json([
            {
              id: "variant-q",
              name: "Cable",
              sku: "CAB",
              is_active: true,
              tracking_mode: "quantity",
            },
            {
              id: "variant-r",
              name: "Charger",
              sku: "CHG",
              is_active: true,
              tracking_mode: "quantity",
            },
          ])
        if (input.endsWith("/api/periods/open")) {
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        }
        if (input.endsWith("/api/inventory/locations")) {
          return json([{ id: "loc-main", code: "MAIN", name: "Current shop" }])
        }
        if (
          input.endsWith("/api/inventory/adjustments") &&
          init?.method === "POST"
        ) {
          attempts.push((init?.body as string) ?? "")
          // The first attempt commits server-side but its response never
          // arrives; the retry must replay under the same key, not post
          // a second adjustment and GL document.
          if (failNext) {
            failNext = false
            throw new Error("response lost")
          }
          return json(
            {
              id: "adj-1",
              location_id: "loc-main",
              reason_code: "damage",
              note: "",
              document_id: "doc-1",
              journal_id: "j-1",
              lines: [],
            },
            201
          )
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("No adjustments yet")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Post adjustment" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "New adjustment" }))
    await user.click(screen.getByRole("combobox", { name: "Period" }))
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getAllByRole("combobox", { name: "Item" })[0])
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
    await user.click(screen.getByRole("button", { name: "Review adjustment" }))
    await user.click(screen.getByRole("button", { name: "Post adjustment" }))
    expect(await screen.findByText("Adjustment failed")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back to edit" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Post adjustment" }))
    await waitFor(() => expect(attempts).toHaveLength(2))
    const first = JSON.parse(attempts[0])
    const second = JSON.parse(attempts[1])
    expect(second).toEqual(first)
  })
})

describe("adjustment review safeguards", () => {
  function mockReviewData() {
    const requests = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === "POST") throw new Error("Review must not post")
      if (input.endsWith("/api/periods/open"))
        return json([
          { id: "period-1", name: "September", starts_on: "2026-09-01" },
        ])
      if (input.endsWith("/api/variants"))
        return json([
          {
            id: "variant-q",
            name: "Cable",
            sku: "CAB",
            is_active: true,
            tracking_mode: "quantity",
          },
        ])
      if (input.endsWith("/api/inventory/locations"))
        return json([{ id: "loc-main", code: "MAIN", name: "Main shop" }])
      return json([
        {
          id: "adj-1",
          reason_code: "damage",
          note: "Broken",
          location_id: "loc-main",
          document_id: "doc-1",
          line_count: 1,
          value_total: "-5.00",
        },
      ])
    })
    vi.stubGlobal("fetch", requests)
    return requests
  }

  it("links real register documents and keeps review nonposting while editing", async () => {
    const requests = mockReviewData()
    const user = userEvent.setup()
    renderWorkspace()
    expect(
      await screen.findByRole("link", { name: "View adjustment document" })
    ).toHaveAttribute("href", "/documents/doc-1")
    expect(screen.getByText("Main shop")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "New adjustment" }))
    await user.click(screen.getByRole("combobox", { name: "Period" }))
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.click(screen.getByRole("combobox", { name: "Item" }))
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.click(
      screen.getByRole("button", { name: "Decrease quantity row 1" })
    )
    await user.click(screen.getByRole("button", { name: "Review adjustment" }))
    expect(screen.getByText("Posting is permanent")).toBeInTheDocument()
    expect(screen.getByText("-1.0000")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back to edit" }))
    expect(screen.getByLabelText("Quantity change row 1")).toHaveValue(
      "-1.0000"
    )
    expect(
      requests.mock.calls.every(([, init]) => init?.method !== "POST")
    ).toBe(true)
  })

  it("blocks Other without a note and zero quantity before review", async () => {
    mockReviewData()
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(
      await screen.findByRole("button", { name: "New adjustment" })
    )
    await user.click(screen.getByRole("combobox", { name: "Period" }))
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.click(screen.getByRole("combobox", { name: "Reason" }))
    await user.click(
      await screen.findByRole("option", { name: "Other (note required)" })
    )
    await user.click(screen.getByRole("button", { name: "Review adjustment" }))
    expect(screen.getByText("Add a note for Other.")).toBeInTheDocument()
    await user.type(
      screen.getByLabelText("Note (required)"),
      "Count correction"
    )
    await user.click(screen.getByRole("combobox", { name: "Item" }))
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 1"), "0")
    await user.click(screen.getByRole("button", { name: "Review adjustment" }))
    expect(screen.getByText(/enter a nonzero quantity/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Post adjustment" })).toBeNull()
  })
})
