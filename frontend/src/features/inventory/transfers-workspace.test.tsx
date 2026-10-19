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

/** Fills New transfer: Current location → Branch counter, one Cable line. */
async function fillDraft(
  user: ReturnType<typeof userEvent.setup>,
  quantity: string
) {
  await user.click(
    await screen.findByRole("combobox", { name: "From location" })
  )
  await user.click(
    await screen.findByRole("option", { name: /Current location/ })
  )
  await user.click(screen.getByRole("combobox", { name: "To location" }))
  await user.click(
    await screen.findByRole("option", { name: /Branch counter/ })
  )
  await user.type(screen.getByLabelText("Note"), "restock")
  const item = screen.getByRole("combobox", { name: "Item 1" })
  await waitFor(() => expect(item).toBeEnabled())
  await user.click(item)
  await user.click(await screen.findByRole("option", { name: "Cable · CABLE" }))
  await user.type(screen.getByLabelText("Quantity 1"), quantity)
}

describe("TransfersWorkspace", () => {
  it("cashiers see a restriction without calling the API", async () => {
    authMock.user = { id: "u3", username: "till", role: "cashier" }
    const fetchMock = vi.fn(async () => json([]))
    vi.stubGlobal("fetch", fetchMock)
    renderWorkspace()
    expect(
      await screen.findByRole("heading", { name: "Transfers" })
    ).toBeInTheDocument()
    expect(screen.getByText("Not permitted")).toBeInTheDocument()
    expect(screen.getByText(/can't view transfers/)).toBeInTheDocument()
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

  it("shows one empty state and a disabled New transfer with one location", async () => {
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
    const reason = await screen.findByRole("heading", {
      name: "Add a second location to move stock.",
    })
    const manage = screen.getByRole("link", { name: "Manage locations" })
    expect(manage).toHaveAttribute("href", "/settings?section=locations")
    const create = screen.getByRole("button", { name: "New transfer" })
    expect(create).toBeDisabled()
    expect(create).toHaveAttribute("aria-describedby", reason.id)
    expect(screen.queryByRole("dialog", { name: "New transfer" })).toBeNull()
    // The register shows no second empty state.
    expect(screen.queryByText("No transfers yet")).toBeNull()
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
    await user.type(within(sheet).getByLabelText("Note"), "restock")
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
    expect(await screen.findByLabelText("Note")).toHaveValue("")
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

    await user.click(screen.getByRole("button", { name: /^Open transfer/ }))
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

  it("asks before discarding a draft and discards only on confirm", async () => {
    const posts: string[] = []
    let current = draftTransfer()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (input.endsWith("/api/inventory/transfers/tr-1/cancel")) {
          posts.push(input)
          current = { ...current, status: "cancelled" }
          return json(current)
        }
        if (input.endsWith("/api/inventory/transfers")) return json([current])
        if (input.endsWith("/api/inventory/transfers/tr-1"))
          return json(current)
        if (init?.method === "POST") posts.push(input)
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(
      await screen.findByRole("button", { name: /^Open transfer/ })
    )
    const sheet = await screen.findByRole("dialog", { name: /→/ })
    // The section is named once, by the sheet.
    expect(
      within(sheet).getAllByRole("heading", { name: "Items" })
    ).toHaveLength(1)
    await user.click(
      await within(sheet).findByRole("button", { name: "Discard draft" })
    )
    const confirm = await screen.findByRole("alertdialog", {
      name: "Discard this draft?",
    })
    await user.click(
      within(confirm).getByRole("button", { name: "Keep draft" })
    )
    expect(posts).toEqual([])

    await user.click(
      within(sheet).getByRole("button", { name: "Discard draft" })
    )
    await user.click(
      within(
        await screen.findByRole("alertdialog", { name: "Discard this draft?" })
      ).getByRole("button", { name: "Discard draft" })
    )
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatch(/\/tr-1\/cancel$/)
    expect(
      await screen.findByText("Draft discarded. No stock was moved.")
    ).toBeInTheDocument()
  })

  it("retains the exact loss movement through unknown and later rejected outcomes", async () => {
    const action = "loss"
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
    await user.click(
      await screen.findByRole("button", { name: /^Open transfer/ })
    )
    await user.type(
      await screen.findByLabelText("Quantity to move for Cable"),
      "1"
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.type(screen.getByLabelText("Note"), "damaged in transit")
    await user.click(
      screen.getByRole("button", { name: "Write off lost stock" })
    )
    expect(
      await screen.findByText("Transfer action failed")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Quantity to move for Cable")).toBeDisabled()
    // The unconfirmed movement holds its sheet open and every other
    // transfer closed until the identical retry settles it.
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull()
    expect(
      screen.getByRole("button", { name: /^Open transfer/, hidden: true })
    ).toBeDisabled()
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
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    await screen.findByText(/Retry rejected/)
    expect(hasRetainedPosting()).toBe(true)
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(hasRetainedPosting()).toBe(false))
    expect(attempts).toHaveLength(3)
    expect(attempts[1]).toBe(attempts[0])
    expect(attempts[2]).toBe(attempts[0])
    expect(JSON.parse(attempts[0]).lines).toEqual([
      { variant_id: "variant-q", device_id: null, quantity: "1" },
    ])
    expect(JSON.parse(attempts[0])).toMatchObject({
      period_id: "per1",
      reason_code: "loss",
      note: "damaged in transit",
    })
  })

  it("draft command retry preserves body and key, and a new draft after success gets a fresh key", async () => {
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
          if (attempts.length === 1) throw new TypeError("Draft response lost")
          if (attempts.length === 2)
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
    await fillDraft(user, "2")
    await user.click(screen.getByRole("button", { name: "Save transfer" }))
    await screen.findByText("Not saved")
    expect(JSON.parse(attempts[0])).toEqual({
      source_location_id: "loc-main",
      dest_location_id: "loc-branch",
      note: "restock",
      idempotency_key: expect.any(String),
      lines: [{ variant_id: "variant-q", quantity: "2" }],
    })
    // The unconfirmed save holds the sheet, unchanged, for the retry.
    expect(screen.getByLabelText("Note")).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull()
    expect(hasRetainedPosting()).toBe(true)
    void router.navigate({ to: "/reports" })
    expect(router.state.location.pathname).toBe("/transfers")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByText(/Draft rejected/)
    expect(screen.getByLabelText("Note")).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(hasRetainedPosting()).toBe(false))
    expect(attempts).toHaveLength(3)
    expect(attempts[1]).toBe(attempts[0])
    expect(attempts[2]).toBe(attempts[0])
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "New transfer" })).toBeNull()
    )
    // A new draft after success is a new operation with a fresh key.
    await user.click(await screen.findByRole("button", { name: "Close" }))
    await user.click(
      await screen.findByRole("button", { name: "New transfer" })
    )
    await fillDraft(user, "2")
    await user.click(screen.getByRole("button", { name: "Save transfer" }))
    await waitFor(() => expect(attempts).toHaveLength(4))
    expect(JSON.parse(attempts[3]).idempotency_key).not.toBe(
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
    await user.click(
      await screen.findByRole("button", { name: /^Open transfer/ })
    )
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

  it("asks before closing a transfer with a typed quantity and clears it on discard", async () => {
    const current = { ...draftTransfer(), status: "dispatched" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method === "POST") throw new Error("Must not move stock")
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (input.endsWith("/api/inventory/transfers")) return json([current])
        if (input.endsWith("/api/inventory/transfers/tr-1"))
          return json(current)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    const openIt = async () =>
      user.click(await screen.findByRole("button", { name: /^Open transfer/ }))
    await openIt()
    await user.type(
      await screen.findByLabelText("Quantity to move for Cable"),
      "1"
    )
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard" })
    )
    await waitFor(() =>
      expect(screen.queryByLabelText("Quantity to move for Cable")).toBeNull()
    )
    await openIt()
    expect(
      await screen.findByLabelText("Quantity to move for Cable")
    ).toHaveValue("")
  })

  it("checks the draft before saving and sends only complete lines", async () => {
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
    const sheet = await screen.findByRole("dialog", { name: "New transfer" })
    // Nothing entered: Save names every missing field and posts nothing.
    await user.click(
      within(sheet).getByRole("button", { name: "Save transfer" })
    )
    expect(
      within(sheet).getByText("Choose where the stock moves from.")
    ).toBeInTheDocument()
    expect(
      within(sheet).getByText("Choose where the stock moves to.")
    ).toBeInTheDocument()
    expect(
      within(sheet).getByText("Add at least one item.")
    ).toBeInTheDocument()
    await fillDraft(user, "2")
    await user.click(screen.getByRole("button", { name: "Add line" }))
    // The second line names an item but no quantity, so nothing posts.
    await user.click(screen.getByRole("combobox", { name: "Item 2" }))
    await user.click(
      await screen.findByRole("option", { name: "Charger · CHARGER" })
    )
    await user.click(screen.getByRole("button", { name: "Save transfer" }))
    expect(
      await within(sheet).findByText("Enter a quantity above 0.")
    ).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    // Removing the unfinished line lets the draft save.
    await user.click(screen.getByRole("button", { name: "Remove item 2" }))
    await user.click(screen.getByRole("button", { name: "Save transfer" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(JSON.parse(posts[0].body).lines).toEqual([
      { variant_id: "variant-q", quantity: "2" },
    ])
  })

  it("cancelled drafts have no movement controls or mutations", async () => {
    authMock.user = { id: "u1", username: "books", role: "owner" }
    const mutations: string[] = []
    const cancelled = { ...draftTransfer(), status: "cancelled" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if ((init?.method ?? "GET") !== "GET") mutations.push(input)
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (input.endsWith("/api/inventory/transfers")) return json([cancelled])
        if (input.endsWith("/api/inventory/transfers/tr-1"))
          return json(cancelled)
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(
      await screen.findByRole("button", { name: /^Open transfer/ })
    )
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
  })

  it.each([
    { status: "dispatched", role: "accountant" },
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
      await user.click(
        await screen.findByRole("button", { name: /^Open transfer/ })
      )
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

  it("received transfers hide movement actions and explain finality", async () => {
    const status = "received"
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
    await user.click(
      await screen.findByRole("button", { name: /^Open transfer/ })
    )
    expect(
      await screen.findByText(/from the other location/)
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Receive" })
    ).not.toBeInTheDocument()
  })

  it("opens a transfer as a full page in place of the register when the viewer chose Full page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/devices")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (input.endsWith("/api/inventory/transfers"))
          return json([draftTransfer()])
        if (input.endsWith("/api/inventory/transfers/tr-1"))
          return json(draftTransfer())
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    window.localStorage.setItem("kawave.transfers.sheet-layout", "page")
    try {
      const user = userEvent.setup()
      renderWorkspace()
      await user.click(
        await screen.findByRole("button", { name: /^Open transfer/ })
      )
      const page = await screen.findByRole("region", { name: "Transfer" })
      expect(screen.queryByRole("dialog")).toBeNull()
      expect(screen.queryByRole("table", { name: "Transfers" })).toBeNull()
      expect(
        await within(page).findByRole("heading", { level: 1 })
      ).toBeInTheDocument()
      // The items and their actions sit in the right column's one section,
      // named once by its tab.
      expect(screen.getByRole("tab", { name: "Items" })).toHaveAttribute(
        "aria-selected",
        "true"
      )
      expect(screen.queryByRole("heading", { name: "Items" })).toBeNull()
      expect(
        await screen.findByRole("button", { name: "Send transfer" })
      ).toBeInTheDocument()

      await user.click(within(page).getByRole("button", { name: "Back" }))
      expect(
        await screen.findByRole("table", { name: "Transfers" })
      ).toBeInTheDocument()
      expect(screen.queryByRole("region", { name: "Transfer" })).toBeNull()
    } finally {
      window.localStorage.removeItem("kawave.transfers.sheet-layout")
    }
  })
})
