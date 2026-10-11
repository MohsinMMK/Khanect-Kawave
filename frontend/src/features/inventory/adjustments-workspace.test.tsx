import { keys } from "@/lib/query-keys"
import {
  hasRetainedPosting,
  blockRetainedPosting,
} from "@/components/command-palette/retained-posting-guard"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  useBlocker,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  Outlet,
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

const originalViewportWidth = window.innerWidth
afterEach(() => {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: originalViewportWidth,
  })
  authMock.user = { id: "u1", username: "owner", role: "owner" }
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function TestPostingBoundary() {
  useBlocker({
    shouldBlockFn: blockRetainedPosting,
    enableBeforeUnload: hasRetainedPosting,
    withResolver: false,
  })
  return <Outlet />
}

function renderWorkspace() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: TestPostingBoundary })
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/adjustments",
    component: () => (
      <QueryClientProvider client={queryClient}>
        <AdjustmentsWorkspace />
      </QueryClientProvider>
    ),
  })
  const awayRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/reports",
    component: () => <p>Away</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute, awayRoute]),
    history: createMemoryHistory({ initialEntries: ["/adjustments"] }),
  })
  return Object.assign(render(<RouterProvider router={router} />), {
    router,
    queryClient,
  })
}

describe("AdjustmentsWorkspace", () => {
  it("non-owners see a restriction without calling the API", async () => {
    authMock.user = { id: "u3", username: "till", role: "cashier" }
    const fetchMock = vi.fn(async () => json([]))
    vi.stubGlobal("fetch", fetchMock)
    renderWorkspace()
    expect(
      await screen.findByText(/Only the owner can make stock corrections/)
    ).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("gates line entry behind an open period", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/adjustments")) return json([])
        if (input.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "September", starts_on: "2026-09-01" },
          ])
        if (input.endsWith("/api/variants")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json([])
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await screen.findByText("No stock corrections yet")
    await user.click(
      screen.getByRole("button", { name: "New stock correction" })
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(screen.queryByRole("combobox", { name: "Item" })).toBeNull()
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("combobox", { name: "Item" })
    ).toBeInTheDocument()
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
            { id: "loc-main", code: "MAIN", name: "Current location" },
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
    expect(
      await screen.findByText("No stock corrections yet")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save stock correction" })
    ).toBeNull()
    await user.click(
      screen.getByRole("button", { name: "New stock correction" })
    )

    // In-transit locations are never offered as adjustment locations.
    await user.click(screen.getByRole("combobox", { name: /Location/ }))
    await waitFor(() => {
      expect(screen.queryByRole("option", { name: /TRANSIT-1/ })).toBeNull()
      expect(
        screen.getByRole("option", { name: /User warehouse/ })
      ).toBeInTheDocument()
    })
    await user.keyboard("{Escape}")
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("combobox", { name: "Reason" }))
    await user.click(await screen.findByRole("option", { name: "Damage" }))
    await user.click(screen.getByRole("button", { name: "More details" }))
    await user.type(
      screen.getByLabelText("Note (optional)"),
      "two broken units"
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(
      (await screen.findAllByRole("combobox", { name: "Item" }))[0]
    )
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
    await user.click(
      screen.getByRole("button", { name: "Review stock correction" })
    )
    expect(posts).toHaveLength(0)
    expect(screen.getByText("Saving is permanent")).toBeInTheDocument()
    expect(
      screen.getByText(
        /Availability and the open accounting period are checked/
      )
    ).toBeVisible()
    expect(
      screen.queryByText(/server checks availability/)
    ).not.toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Save stock correction" })
    )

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
          return json([
            { id: "loc-main", code: "MAIN", name: "Current location" },
          ])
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
    expect(
      await screen.findByText("No stock corrections yet")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save stock correction" })
    ).toBeNull()
    await user.click(
      screen.getByRole("button", { name: "New stock correction" })
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(
      (await screen.findAllByRole("combobox", { name: "Item" }))[0]
    )
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
    await user.click(screen.getByRole("button", { name: "Add another line" }))
    // Second row names a variant but no quantity: review stays unavailable
    // so a partial draft can never reach posting.
    await user.click(screen.getAllByRole("combobox", { name: "Item" })[1])
    await user.click(
      await screen.findByRole("option", { name: "Charger · CHG" })
    )
    expect(
      screen.getByRole("button", { name: "Review stock correction" })
    ).toBeDisabled()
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
          return json([
            { id: "loc-main", code: "MAIN", name: "Current location" },
          ])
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
    expect(
      await screen.findByText("No stock corrections yet")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save stock correction" })
    ).toBeNull()
    await user.click(
      screen.getByRole("button", { name: "New stock correction" })
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(
      (await screen.findAllByRole("combobox", { name: "Item" }))[0]
    )
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 1"), "-4")
    await user.click(screen.getByText("More stock details"))
    await user.click(screen.getByRole("button", { name: "Add batch" }))
    await user.selectOptions(
      await screen.findByLabelText("Shortage row 1 batch 1"),
      "lot-b"
    )
    await user.type(screen.getByLabelText("Shortage row 1 quantity 1"), "4")
    await user.click(
      screen.getByRole("button", { name: "Review stock correction" })
    )
    await user.click(
      screen.getByRole("button", { name: "Save stock correction" })
    )
    await waitFor(() => expect(posts).toHaveLength(1))
    const body = JSON.parse(posts[0].body)
    expect(body.lines[0]).toMatchObject({
      variant_id: "variant-q",
      quantity_change: "-4",
      shortage_lots: [{ lot_id: "lot-b", quantity: "4" }],
    })
  })

  it("reviews supplier and device names instead of raw ids", async () => {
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
              id: "variant-s",
              name: "Phone",
              sku: "PHONE",
              is_active: true,
              tracking_mode: "serialized",
            },
          ])
        if (input.endsWith("/api/periods/open")) {
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        }
        if (input.endsWith("/api/inventory/locations")) {
          return json([
            { id: "loc-main", code: "MAIN", name: "Current location" },
          ])
        }
        if (input.endsWith("/api/parties")) {
          return json([{ id: "sup-1", display_name: "Gulf Supplier" }])
        }
        if (input.endsWith("/api/devices")) {
          return json([
            {
              id: "dev-9",
              identifiers: [
                { identifier_type: "imei", value: "490154203237518" },
              ],
            },
          ])
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(
      await screen.findByText("No stock corrections yet")
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "New stock correction" })
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(
      (await screen.findAllByRole("combobox", { name: "Item" }))[0]
    )
    await user.click(
      await screen.findByRole("option", { name: "Phone · PHONE" })
    )
    await user.type(screen.getByLabelText("Quantity change row 1"), "-1")
    await user.type(screen.getByLabelText("Device row 1"), "dev-9")
    await user.click(screen.getByRole("button", { name: "Add another line" }))
    await user.click(screen.getAllByRole("combobox", { name: "Item" })[1])
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 2"), "2")
    await user.type(screen.getByLabelText("Batch supplier row 2"), "sup-1")
    await user.click(
      screen.getByRole("button", { name: "Review stock correction" })
    )
    expect(
      await screen.findByText(/Device: 490154203237518/)
    ).toBeInTheDocument()
    expect(
      await screen.findByText(/Supplier: Gulf Supplier/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/dev-9/)).not.toBeInTheDocument()
    expect(screen.queryByText(/sup-1/)).not.toBeInTheDocument()
  })

  it.each([1280, 390])(
    "retry after a lost response stays retained at %s px",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      })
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
            return json([
              { id: "loc-main", code: "MAIN", name: "Current location" },
            ])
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
      const { router, queryClient } = renderWorkspace()
      expect(
        await screen.findByText("No stock corrections yet")
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Save stock correction" })
      ).toBeNull()
      await user.click(
        screen.getByRole("button", { name: "New stock correction" })
      )
      await user.click(
        screen.getByRole("combobox", { name: "Accounting period" })
      )
      await user.click(await screen.findByRole("option", { name: /2026-09/ }))
      await user.click(screen.getByRole("button", { name: "Continue" }))
      await user.click(
        (await screen.findAllByRole("combobox", { name: "Item" }))[0]
      )
      await user.click(
        await screen.findByRole("option", { name: "Cable · CAB" })
      )
      await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
      await user.click(
        screen.getByRole("button", { name: "Review stock correction" })
      )
      await user.click(
        screen.getByRole("button", { name: "Save stock correction" })
      )
      expect(
        await screen.findByText("Stock correction failed")
      ).toBeInTheDocument()
      // The outcome is unconfirmed: the post may have committed, so header
      // Back, step changes and editing lock while the identical retry stays
      // available.
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Back to edit" })
      ).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Save stock correction" })
      ).toBeEnabled()
      queryClient.setQueryData(keys.variants, [
        { id: "variant-q", tracking_mode: "serialized" },
      ])
      expect(hasRetainedPosting()).toBe(true)
      void router.navigate({ to: "/reports" })
      expect(router.state.location.pathname).toBe("/adjustments")
      expect(blockRetainedPosting()).toBe(true)
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull()
      await user.keyboard("{Escape}")
      expect(
        screen.getByRole("button", { name: "Save stock correction" })
      ).toBeVisible()
      await user.click(
        screen.getByRole("button", { name: "Save stock correction" })
      )
      await waitFor(() => expect(attempts).toHaveLength(2))
      // Byte-identical body and key: the retry replays, never double-posts.
      expect(attempts[1]).toBe(attempts[0])
      await waitFor(() => expect(hasRetainedPosting()).toBe(false))
      await waitFor(() =>
        expect(screen.getByText("Stock correction saved")).toHaveFocus()
      )
    }
  )

  it("clears the key only through Back to edit after a definite rejection", async () => {
    const attempts: string[] = []
    let attempt = 0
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
          ])
        if (input.endsWith("/api/periods/open")) {
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        }
        if (input.endsWith("/api/inventory/locations")) {
          return json([
            { id: "loc-main", code: "MAIN", name: "Current location" },
          ])
        }
        if (
          input.endsWith("/api/inventory/adjustments") &&
          init?.method === "POST"
        ) {
          attempt += 1
          attempts.push((init?.body as string) ?? "")
          // The server definitely rejected the first body: nothing was
          // recorded, so editing may continue under a fresh key.
          if (attempt === 1) {
            return json(
              { error: { code: "validation_failed", message: "Bad line" } },
              400
            )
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
    expect(
      await screen.findByText("No stock corrections yet")
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "New stock correction" })
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
    await user.click(
      screen.getByRole("button", { name: "Review stock correction" })
    )
    await user.click(
      screen.getByRole("button", { name: "Save stock correction" })
    )
    expect(
      await screen.findByText("Stock correction failed")
    ).toBeInTheDocument()
    // A definite rejection leaves navigation unlocked and Back to edit
    // available; it is the only path that rotates the key.
    expect(screen.getByRole("button", { name: "Back" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "Back to edit" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Back to edit" }))
    await user.click(
      screen.getByRole("button", { name: "Review stock correction" })
    )
    await user.click(
      screen.getByRole("button", { name: "Save stock correction" })
    )
    await waitFor(() => expect(attempts).toHaveLength(2))
    const first = JSON.parse(attempts[0])
    const second = JSON.parse(attempts[1])
    expect(second.idempotency_key).not.toBe(first.idempotency_key)
    expect(second.lines).toEqual(first.lines)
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
      await screen.findByRole("link", { name: "View stock correction" })
    ).toHaveAttribute("href", "/documents/doc-1")
    expect(screen.getByText("Main shop")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "New stock correction" })
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.click(
      screen.getByRole("button", { name: "Decrease quantity row 1" })
    )
    await user.click(
      screen.getByRole("button", { name: "Review stock correction" })
    )
    expect(screen.getByText("Saving is permanent")).toBeInTheDocument()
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
      await screen.findByRole("button", { name: "New stock correction" })
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.click(screen.getByRole("combobox", { name: "Reason" }))
    await user.click(
      await screen.findByRole("option", { name: "Other (note required)" })
    )
    // The Other reason reveals the note without opening More details, and
    // the first step stays blocked until the note holds a value.
    expect(screen.getByLabelText("Note (required)")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.type(
      screen.getByLabelText("Note (required)"),
      "Counted stock was wrong"
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("combobox", { name: "Item" }))
    await user.click(await screen.findByRole("option", { name: "Cable · CAB" }))
    await user.type(screen.getByLabelText("Quantity change row 1"), "0")
    // A zero quantity keeps Lines invalid: review is unreachable, so the
    // draft can never reach posting.
    expect(
      screen.getByRole("button", { name: "Review stock correction" })
    ).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Save stock correction" })
    ).toBeNull()
  })

  it("preselects the single open period, names the location and hints only what is missing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/adjustments")) return json([])
        if (input.endsWith("/api/periods/open")) {
          return json([
            {
              id: "period-now",
              name: "This year",
              starts_on: "2000-01-01",
              ends_on: "2999-12-31",
              status: "open",
            },
          ])
        }
        if (input.endsWith("/api/inventory/locations")) {
          return json([
            {
              id: "loc_current_shop",
              code: "MAIN",
              name: "Current shop",
              is_current: true,
            },
          ])
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(
      await screen.findByRole("button", { name: "New stock correction" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Accounting period" })
      ).toHaveTextContent("This year")
    )
    expect(
      screen.getByRole("combobox", { name: /Location/ })
    ).toHaveTextContent("Main shop")
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    await user.click(screen.getByRole("combobox", { name: "Reason" }))
    await user.click(await screen.findByRole("option", { name: /Other/ }))
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(
      screen.getByText("Add a note for the Other reason.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Choose an accounting period/)).toBeNull()
  })
})
