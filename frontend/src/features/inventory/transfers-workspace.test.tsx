import { keys } from "@/lib/query-keys"
import {
  blockRetainedPosting,
  hasRetainedPosting,
} from "@/components/command-palette/retained-posting-guard"
import { SidebarProvider } from "@/components/ui/sidebar"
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
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { businessQueryKey } from "@/lib/session-runtime"
import type { AuthUser, InventoryTransfer } from "@/lib/types"
import { TransfersWorkspace } from "./transfers-workspace"

const authMock = vi.hoisted(() => ({
  user: { id: "u1", username: "books", role: "accountant" } as AuthUser,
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

afterEach(() => {
  authMock.user = { id: "u1", username: "books", role: "accountant" }
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function draftTransfer(): InventoryTransfer {
  return {
    id: "tr-1",
    source_location_id: "loc-main",
    dest_location_id: "loc-branch",
    status: "draft",
    note: "restock",
    lines: [
      {
        id: "line-1",
        variant_id: "variant-q",
        device_id: null,
        requested_quantity: "4.0000",
        dispatched_quantity: "0.0000",
        received_quantity: "0.0000",
        returned_quantity: "0.0000",
        lost_quantity: "0.0000",
        carried_unit_cost: "0.00",
        carried_value: "0.00",
      },
    ],
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-20T10:00:00Z",
    dispatched_at: null,
    completed_at: null,
  }
}

function TestPostingBoundary() {
  useBlocker({
    shouldBlockFn: blockRetainedPosting,
    enableBeforeUnload: hasRetainedPosting,
    withResolver: false,
  })
  return <Outlet />
}

function renderWorkspace(initialEntry = "/transfers") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: TestPostingBoundary })
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/transfers",
    // Mirrors routes/_app/transfers.tsx so ?create=true reaches the workspace.
    validateSearch: (
      search: Record<string, unknown>
    ): { create?: boolean } => ({
      create:
        search.create === true || search.create === "true" ? true : undefined,
    }),
    component: function TransfersPage() {
      const { create } = pageRoute.useSearch()
      return (
        <QueryClientProvider client={queryClient}>
          <SidebarProvider>
            <TransfersWorkspace createRequested={create} />
          </SidebarProvider>
        </QueryClientProvider>
      )
    },
  })
  const awayRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/reports",
    component: () => <p>Away</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute, awayRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  return Object.assign(render(<RouterProvider router={router} />), {
    router,
    queryClient,
  })
}

const VARIANTS = [
  {
    id: "variant-q",
    product_id: "product-q",
    name: "Cable",
    sku: "CABLE",
    tracking_mode: "quantity",
    is_active: true,
    condition_default: "new",
    barcode: null,
    required_identifier_kind: null,
    base_selling_price: null,
  },
  {
    id: "variant-r",
    product_id: "product-r",
    name: "Charger",
    sku: "CHARGER",
    tracking_mode: "quantity",
    is_active: true,
    condition_default: "new",
    barcode: null,
    required_identifier_kind: null,
    base_selling_price: null,
  },
]

const LOCATIONS = [
  { id: "loc-main", code: "MAIN", name: "Current location", is_active: true },
  { id: "loc-branch", code: "DOHA-2", name: "Branch counter", is_active: true },
]

describe("TransfersWorkspace", () => {
  it("cashiers see a restriction without calling the API", async () => {
    authMock.user = { id: "u3", username: "till", role: "cashier" }
    const fetchMock = vi.fn(async () => json([]))
    vi.stubGlobal("fetch", fetchMock)
    renderWorkspace()
    expect(await screen.findByText(/no transfer/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("excludes reserved transit ID but allows a user-owned TRANSIT code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations"))
          return json([
            ...LOCATIONS,
            {
              id: "loc_transit",
              code: "TRANSIT-1",
              name: "In transit",
              is_active: true,
            },
            {
              id: "user-transit",
              code: "TRANSIT",
              name: "User warehouse",
              is_active: true,
            },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(
      await screen.findByRole("button", { name: "New transfer" })
    )
    await user.click(await screen.findByRole("combobox", { name: /From/ }))
    expect(
      await screen.findByRole("option", { name: /User warehouse/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("option", { name: /In transit/ })).toBeNull()
  })

  it("points to Settings › Locations when the shop has one location", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations"))
          return json([
            LOCATIONS[0],
            {
              id: "loc_transit",
              code: "TRANSIT-1",
              name: "In transit",
              is_active: true,
            },
          ])
        return json([])
      })
    )
    renderWorkspace()
    expect(
      await screen.findByText("Add a second location first")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Settings › Locations" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("combobox", { name: /From/ })).toBeNull()
    expect(screen.queryByRole("button", { name: "New transfer" })).toBeNull()
  })

  it("opens New transfer from ?create=true and clears the parameter", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        return json([])
      })
    )
    const { router } = renderWorkspace("/transfers?create=true")
    expect(
      await screen.findByRole("dialog", { name: "New transfer" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty("create")
    )
    expect(router.state.location.pathname).toBe("/transfers")
  })

  it("asks before discarding an entered draft and resets it on discard", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(
      await screen.findByRole("button", { name: "New transfer" })
    )
    const sheet = await screen.findByRole("dialog", { name: "New transfer" })
    await user.type(within(sheet).getByLabelText("Note (optional)"), "restock")
    await user.keyboard("{Escape}")
    const confirm = await screen.findByRole("alertdialog")
    // The sheet stays open, inert, behind the confirmation.
    expect(
      screen.getByRole("dialog", { name: "New transfer", hidden: true })
    ).toBeInTheDocument()
    await user.click(within(confirm).getByRole("button", { name: /discard/i }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "New transfer" })).toBeNull()
    )
    await user.click(screen.getByRole("button", { name: "New transfer" }))
    expect(await screen.findByLabelText("Note (optional)")).toHaveValue("")
  })

  it("creates a draft then dispatches the full draft", async () => {
    const posts: { url: string; body: string }[] = []
    let current = draftTransfer()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (
          input.endsWith("/api/inventory/transfers") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return json([current])
        }
        if (input.endsWith("/api/inventory/transfers/tr-1")) {
          return json(current)
        }
        if (
          input.endsWith("/api/inventory/transfers") &&
          init?.method === "POST"
        ) {
          posts.push({ url: input, body: (init?.body as string) ?? "" })
          return json(current, 201)
        }
        if (input.endsWith("/api/inventory/transfers/tr-1/dispatch")) {
          posts.push({ url: input, body: (init?.body as string) ?? "" })
          current = { ...current, status: "dispatched" }
          return json(current)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(await screen.findByText("restock")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Open" }))
    expect(
      await screen.findByText(
        "Sending takes every item, in full, out of the From location. It stays on its way until it is received."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByLabelText("Quantity to move for Cable")
    ).not.toBeInTheDocument()
    const dispatchQuantity = screen.getByText("4.0000", { exact: true })
    expect(dispatchQuantity.tagName).toBe("BDI")
    expect(dispatchQuantity).toHaveAttribute("dir", "ltr")
    expect(
      screen.getByText(
        "Asked for 4.0000 · Sent 0.0000 · Received 0.0000 · Sent back 0.0000 · Lost 0.0000"
      )
    ).toBeInTheDocument()
    await user.click(
      await screen.findByRole("button", { name: "Send transfer" })
    )
    await waitFor(() => {
      expect(posts.some((request) => request.url.endsWith("/dispatch"))).toBe(
        true
      )
    })
    const dispatch = posts.find((request) => request.url.endsWith("/dispatch"))
    expect(JSON.parse(dispatch!.body)).toEqual({
      idempotency_key: expect.any(String),
    })
    expect(await screen.findAllByText("On its way")).toHaveLength(2)
  })

  it.each(["receive", "return", "loss"] as const)(
    "retains the exact %s movement through unknown and later rejected outcomes",
    async (action) => {
      authMock.user = { id: "u1", username: "owner", role: "owner" }
      const attempts: string[] = []
      let current = { ...draftTransfer(), status: "dispatched" }
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string, init?: RequestInit) => {
          if (input.endsWith("/api/variants")) return json(VARIANTS)
          if (input.endsWith("/api/devices")) return json([])
          if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
          if (input.endsWith("/api/inventory/transfers")) return json([current])
          if (input.endsWith("/api/inventory/transfers/tr-1"))
            return json(current)
          if (input.endsWith("/api/periods/open"))
            return json([
              {
                id: "per1",
                name: "September",
                starts_on: "2026-09-01",
                ends_on: "2026-09-30",
              },
            ])
          if (input.endsWith(`/api/inventory/transfers/tr-1/${action}`)) {
            attempts.push((init?.body as string) ?? "")
            // The first attempt commits server-side but its response never
            // arrives; the retry must replay under the same key, not post
            // a second movement.
            if (attempts.length === 1) throw new Error("response lost")
            if (attempts.length === 2)
              return json(
                {
                  error: {
                    code: "validation_failed",
                    message: "Retry rejected",
                  },
                },
                400
              )
            return json(current)
          }
          return json({ error: { code: "not_found", message: input } }, 404)
        })
      )
      const user = userEvent.setup()
      const { router, queryClient } = renderWorkspace()
      await user.click(await screen.findByRole("button", { name: "Open" }))
      await user.type(
        await screen.findByLabelText("Quantity to move for Cable"),
        "1"
      )
      if (action === "loss") {
        await user.click(
          screen.getByRole("combobox", { name: "Accounting period" })
        )
        await user.click(
          await screen.findByRole("option", { name: /September/ })
        )
        await user.type(screen.getByLabelText("Note"), "damaged in transit")
      }
      const actionLabel =
        action === "receive"
          ? "Receive"
          : action === "return"
            ? "Send the rest back"
            : "Write off lost stock"
      await user.click(screen.getByRole("button", { name: actionLabel }))
      expect(
        await screen.findByText("Transfer action failed")
      ).toBeInTheDocument()
      expect(screen.getByLabelText("Quantity to move for Cable")).toBeDisabled()
      expect(screen.getByRole("button", { name: "Selected" })).toBeDisabled()
      expect(screen.getByRole("button", { name: "Receive" })).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Send the rest back" })
      ).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Write off lost stock" })
      ).toBeDisabled()
      expect(
        screen.getByRole("combobox", { name: "Accounting period" })
      ).toBeDisabled()
      expect(hasRetainedPosting()).toBe(true)
      void router.navigate({ to: "/reports" })
      expect(router.state.location.pathname).toBe("/transfers")
      queryClient.setQueryData(keys.transfer("tr-1"), {
        ...current,
        status: "closed",
      })
      await user.click(
        await screen.findByRole("button", { name: `Retry ${action}` })
      )
      await screen.findByText(/Retry rejected/)
      expect(hasRetainedPosting()).toBe(true)
      await user.click(screen.getByRole("button", { name: `Retry ${action}` }))
      await waitFor(() => expect(hasRetainedPosting()).toBe(false))
      expect(attempts).toHaveLength(3)
      expect(attempts[1]).toBe(attempts[0])
      expect(attempts[2]).toBe(attempts[0])
      expect(JSON.parse(attempts[0]).lines).toEqual([
        { variant_id: "variant-q", device_id: null, quantity: "1" },
      ])
      if (action === "loss")
        expect(JSON.parse(attempts[0])).toMatchObject({
          period_id: "per1",
          reason_code: "loss",
          note: "damaged in transit",
        })
    }
  )

  it.each(["unknown", "rejected"] as const)(
    "draft command retry preserves body and key (%s)",
    async (outcome) => {
      const attempts: string[] = []
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string, init?: RequestInit) => {
          if (input.endsWith("/api/variants")) return json(VARIANTS)
          if (input.endsWith("/api/devices")) return json([])
          if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
          if (
            input.endsWith("/api/inventory/transfers") &&
            init?.method === "POST"
          ) {
            if (typeof init.body !== "string")
              throw new Error("Missing transfer body")
            attempts.push(init.body)
            if (outcome === "unknown" && attempts.length === 1)
              throw new TypeError("Draft response lost")
            if (
              (outcome === "unknown" && attempts.length === 2) ||
              (outcome === "rejected" && attempts.length === 1)
            )
              return json(
                {
                  error: {
                    code: "validation_failed",
                    message: "Draft rejected",
                  },
                },
                400
              )
            return json(draftTransfer(), 201)
          }
          if (input.endsWith("/api/inventory/transfers/tr-1"))
            return json(draftTransfer())
          return json([])
        })
      )
      const user = userEvent.setup()
      const { router } = renderWorkspace()
      await user.click(
        await screen.findByRole("button", { name: "New transfer" })
      )
      await user.click(await screen.findByRole("combobox", { name: "From" }))
      await user.click(
        await screen.findByRole("option", { name: /Current location/ })
      )
      await user.click(screen.getByRole("combobox", { name: "To" }))
      await user.click(
        await screen.findByRole("option", { name: /Branch counter/ })
      )
      await user.type(screen.getByLabelText("Note (optional)"), "restock")
      await user.click(screen.getByRole("button", { name: "Continue" }))
      await user.click(screen.getByRole("combobox", { name: "Item 1" }))
      await user.click(
        await screen.findByRole("option", { name: "Cable · CABLE" })
      )
      await user.type(screen.getByLabelText("Quantity row 1"), "2")
      await user.click(
        screen.getByRole("button", { name: "Continue to review" })
      )
      await user.click(screen.getByRole("button", { name: "Save draft" }))
      await screen.findByText("Could not save the draft")
      if (outcome === "unknown") {
        expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
        expect(hasRetainedPosting()).toBe(true)
        void router.navigate({ to: "/reports" })
        expect(router.state.location.pathname).toBe("/transfers")
        await user.click(screen.getByRole("button", { name: "Try again" }))
        await screen.findByText(/Draft rejected/)
        expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
        await user.click(screen.getByRole("button", { name: "Try again" }))
        await waitFor(() => expect(hasRetainedPosting()).toBe(false))
        expect(attempts).toHaveLength(3)
        expect(attempts[1]).toBe(attempts[0])
        expect(attempts[2]).toBe(attempts[0])
      } else {
        expect(hasRetainedPosting()).toBe(false)
        await user.click(screen.getByRole("button", { name: "Back" }))
        await user.clear(screen.getByLabelText("Quantity row 1"))
        await user.type(screen.getByLabelText("Quantity row 1"), "3")
        await user.click(
          screen.getByRole("button", { name: "Continue to review" })
        )
        await user.click(screen.getByRole("button", { name: "Save draft" }))
        await waitFor(() => expect(attempts).toHaveLength(2))
        expect(JSON.parse(attempts[1]).idempotency_key).not.toBe(
          JSON.parse(attempts[0]).idempotency_key
        )
        expect(JSON.parse(attempts[1]).lines[0].quantity).toBe("3")
      }
    }
  )

  it("a new operation after success gets a fresh key", async () => {
    const attempts: string[] = []
    let current = { ...draftTransfer(), status: "dispatched" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (input.endsWith("/api/inventory/transfers")) return json([current])
        if (input.endsWith("/api/inventory/transfers/tr-1"))
          return json(current)
        if (input.endsWith("/api/inventory/transfers/tr-1/receive")) {
          attempts.push((init?.body as string) ?? "")
          return json(current)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    const qty = await screen.findByLabelText("Quantity to move for Cable")
    await user.type(qty, "1")
    await user.click(screen.getByRole("button", { name: "Receive" }))
    await waitFor(() => expect(attempts).toHaveLength(1))
    // Success clears inputs and the key; the next attempt is a new operation.
    await user.type(
      await screen.findByLabelText("Quantity to move for Cable"),
      "0.5"
    )
    await user.click(screen.getByRole("button", { name: "Receive" }))
    await waitFor(() => expect(attempts).toHaveLength(2))
    expect(JSON.parse(attempts[1]).idempotency_key).not.toBe(
      JSON.parse(attempts[0]).idempotency_key
    )
  })

  it("refreshes the device picker, stock and reports after a receive", async () => {
    let deviceReads = 0
    const current = { ...draftTransfer(), status: "dispatched" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) {
          deviceReads += 1
          return json([])
        }
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (input.endsWith("/api/inventory/transfers")) return json([current])
        if (input.endsWith("/api/inventory/transfers/tr-1"))
          return json(current)
        if (input.endsWith("/api/inventory/transfers/tr-1/receive"))
          return json(current)
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderWorkspace()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await waitFor(() => expect(deviceReads).toBe(1))
    await user.type(
      await screen.findByLabelText("Quantity to move for Cable"),
      "1"
    )
    await user.click(screen.getByRole("button", { name: "Receive" }))
    // The picker would otherwise keep showing a received device at its old
    // location.
    await waitFor(() => expect(deviceReads).toBe(2))
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey)
    expect(keys).toContainEqual(businessQueryKey(["devices"]))
    expect(keys).toContainEqual(businessQueryKey(["inventory"]))
    expect(keys).toContainEqual(businessQueryKey(["reports"]))
  })

  it("rejects a partially completed draft row without sending any request", async () => {
    const posts: { url: string; body: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (
          input.endsWith("/api/inventory/transfers") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return json([])
        }
        if (
          input.endsWith("/api/inventory/transfers") &&
          init?.method === "POST"
        ) {
          posts.push({ url: input, body: (init?.body as string) ?? "" })
          return json(draftTransfer(), 201)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(
      await screen.findByRole("button", { name: "New transfer" })
    )
    expect(
      await screen.findByRole("dialog", { name: "New transfer" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull()
    await user.click(await screen.findByRole("combobox", { name: "From" }))
    await user.click(
      await screen.findByRole("option", { name: /Current location/ })
    )
    await user.click(screen.getByRole("combobox", { name: "To" }))
    await user.click(
      await screen.findByRole("option", { name: /Branch counter/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("combobox", { name: "Item 1" }))
    await user.click(
      await screen.findByRole("option", { name: "Cable · CABLE" })
    )
    await user.type(screen.getByLabelText("Quantity row 1"), "2")
    await user.click(screen.getByRole("button", { name: "Add line" }))
    // Second row names a variant but no quantity: Lines stays invalid, so
    // review (and its Save draft) is unreachable and nothing posts.
    await user.click(screen.getByRole("combobox", { name: "Item 2" }))
    await user.click(
      await screen.findByRole("option", { name: "Charger · CHARGER" })
    )
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull()
    expect(posts).toHaveLength(0)
  })

  it.each(["accountant", "owner"] as const)(
    "cancelled drafts have no movement controls or mutations for %s",
    async (role) => {
      authMock.user = { id: "u1", username: "books", role }
      const mutations: string[] = []
      const cancelled = { ...draftTransfer(), status: "cancelled" }
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string, init?: RequestInit) => {
          if ((init?.method ?? "GET") !== "GET") mutations.push(input)
          if (input.endsWith("/api/variants")) return json(VARIANTS)
          if (input.endsWith("/api/devices")) return json([])
          if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
          if (input.endsWith("/api/inventory/transfers"))
            return json([cancelled])
          if (input.endsWith("/api/inventory/transfers/tr-1"))
            return json(cancelled)
          return json({ error: { code: "not_found", message: input } }, 404)
        })
      )
      const user = userEvent.setup()
      renderWorkspace()
      await user.click(await screen.findByRole("button", { name: "Open" }))
      expect(
        await screen.findByText("Draft discarded. No stock was moved.")
      ).toBeInTheDocument()
      expect(
        screen.getByText(
          "Asked for 4.0000 · Sent 0.0000 · Received 0.0000 · Sent back 0.0000 · Lost 0.0000"
        )
      ).toBeInTheDocument()
      expect(screen.queryByLabelText(/Move quantity/)).not.toBeInTheDocument()
      for (const name of [
        "Send transfer",
        "Discard draft",
        "Receive",
        "Send the rest back",
        "Write off lost stock",
      ]) {
        expect(screen.queryByRole("button", { name })).not.toBeInTheDocument()
      }
      expect(
        screen.queryByRole("region", { name: "Lost in transit" })
      ).not.toBeInTheDocument()
      expect(screen.queryByLabelText("Reason")).not.toBeInTheDocument()
      expect(screen.queryByLabelText("Note")).not.toBeInTheDocument()
      expect(
        screen.queryByText(/from the other location/)
      ).not.toBeInTheDocument()
      expect(mutations).toEqual([])
    }
  )

  it.each([
    { status: "dispatched", role: "accountant" },
    { status: "dispatched", role: "owner" },
    { status: "partially_received", role: "accountant" },
    { status: "partially_received", role: "owner" },
  ] as const)(
    "$status preserves partial receive and return controls for $role",
    async ({ status, role }) => {
      authMock.user = { id: "u1", username: "books", role }
      const posts: { url: string; body: string }[] = []
      const current: InventoryTransfer = {
        ...draftTransfer(),
        status,
        lines: draftTransfer().lines.map((line) => ({
          ...line,
          dispatched_quantity: "4.0000",
          received_quantity:
            status === "partially_received" ? "2.7500" : "0.0000",
        })),
      }
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string, init?: RequestInit) => {
          if (init?.method === "POST") {
            posts.push({ url: input, body: (init.body as string) ?? "" })
            return json(current)
          }
          if (input.endsWith("/api/variants")) return json(VARIANTS)
          if (input.endsWith("/api/devices")) return json([])
          if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
          if (input.endsWith("/api/inventory/transfers")) return json([current])
          if (input.endsWith("/api/inventory/transfers/tr-1"))
            return json(current)
          if (input.endsWith("/api/periods")) return json([])
          return json({ error: { code: "not_found", message: input } }, 404)
        })
      )
      const user = userEvent.setup()
      renderWorkspace()
      await user.click(await screen.findByRole("button", { name: "Open" }))
      const quantity = await screen.findByLabelText(
        "Quantity to move for Cable"
      )
      expect(quantity).toHaveAttribute(
        "placeholder",
        status === "partially_received" ? "1.2500" : "4.0000"
      )
      expect(
        screen.queryByRole("button", { name: "Send transfer" })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Discard draft" })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Write off lost stock" }) !== null
      ).toBe(role === "owner")
      await user.type(quantity, "0.2500")
      await user.click(screen.getByRole("button", { name: "Receive" }))
      await waitFor(() => expect(posts).toHaveLength(1))
      await waitFor(() => expect(quantity).toHaveValue(""))
      await user.type(quantity, "0.1250")
      await user.click(
        screen.getByRole("button", { name: "Send the rest back" })
      )
      await waitFor(() => expect(posts).toHaveLength(2))
      expect(posts[0].url).toMatch(/\/tr-1\/receive$/)
      expect(JSON.parse(posts[0].body)).toEqual({
        idempotency_key: expect.any(String),
        lines: [
          { variant_id: "variant-q", device_id: null, quantity: "0.2500" },
        ],
      })
      expect(posts[1].url).toMatch(/\/tr-1\/return$/)
      expect(JSON.parse(posts[1].body)).toEqual({
        idempotency_key: expect.any(String),
        lines: [
          { variant_id: "variant-q", device_id: null, quantity: "0.1250" },
        ],
      })
    }
  )

  it.each(["received", "closed"])(
    "%s transfers hide movement actions and explain finality",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          if (input.endsWith("/api/variants")) return json(VARIANTS)
          if (input.endsWith("/api/devices")) return json([])
          if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
          if (input.endsWith("/api/inventory/transfers")) {
            return json([{ ...draftTransfer(), status }])
          }
          if (input.endsWith("/api/inventory/transfers/tr-1")) {
            return json({ ...draftTransfer(), status })
          }
          return json({ error: { code: "not_found", message: input } }, 404)
        })
      )
      const user = userEvent.setup()
      renderWorkspace()
      await user.click(await screen.findByRole("button", { name: "Open" }))
      expect(
        await screen.findByText(/from the other location/)
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Receive" })
      ).not.toBeInTheDocument()
    }
  )
})
