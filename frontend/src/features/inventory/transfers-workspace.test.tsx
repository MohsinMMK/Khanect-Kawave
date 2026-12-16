import { keys } from "@/lib/query-keys"
import {
  blockRetainedPosting,
  hasRetainedPosting,
} from "@/components/command-palette/retained-posting-guard"
import { SidebarProvider } from "@/components/ui/sidebar"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  useBlocker,
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  Outlet,
} from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { businessQueryKey } from "@/lib/session-runtime"
import type { AuthUser, InventoryTransfer } from "@/lib/types"
import { TransfersWorkspace } from "./transfers-workspace"

const authMock = vi.hoisted(() => ({
  user: { id: "u1", username: "books", role: "accountant" } as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: authMock.user,
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

afterEach(() => {
  addressHistory?.destroy()
  addressHistory = undefined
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

/** Only a real history asks before Back; a memory one just goes. */
let addressHistory: ReturnType<typeof createBrowserHistory> | undefined
function browserHistory(path: string) {
  window.history.replaceState(null, "", path)
  addressHistory = createBrowserHistory()
  return addressHistory
}

/** `addressed` keeps the open transfer in the address, as the route does. */
function renderWorkspace(initialEntry = "/transfers", addressed = false) {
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
    ): { create?: boolean; transfer?: string } => ({
      create:
        search.create === true || search.create === "true" ? true : undefined,
      transfer:
        typeof search.transfer === "string" ? search.transfer : undefined,
    }),
    component: function TransfersPage() {
      const { create, transfer } = pageRoute.useSearch()
      return (
        <QueryClientProvider client={queryClient}>
          <SidebarProvider>
            <TransfersWorkspace
              createRequested={create}
              {...(addressed && {
                search: { transfer },
                onSearchChange: (patch) =>
                  void router.navigate({
                    to: "/transfers",
                    search: { transfer: patch.transfer },
                    replace: true,
                  }),
              })}
            />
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
    history: addressed
      ? browserHistory(initialEntry)
      : createMemoryHistory({ initialEntries: [initialEntry] }),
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

/** The register row's Open button; the draft goes from Current location to Branch counter. */
const OPEN_ROW = /^Open Current location → Branch counter/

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
    // The register's own New (the toolbar's) opens New transfer.
    await user.click(await screen.findByRole("button", { name: "New" }))
    await user.click(await screen.findByRole("combobox", { name: /From/ }))
    expect(
      await screen.findByRole("option", { name: /User warehouse/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("option", { name: /In transit/ })).toBeNull()
  })

  it("leaves New out with its reason while there is one location", async () => {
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
    expect(reason).toBeInTheDocument()
    // The shell has no disabled New, so New is left out until a second
    // location exists.
    expect(screen.queryByRole("button", { name: "New" })).toBeNull()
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
    expect(
      await screen.findByRole("button", { name: OPEN_ROW })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: OPEN_ROW }))
    expect(
      await screen.findByText(
        "Sending takes every item, in full, out of the From location. It stays on its way until it is received."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByLabelText("Quantity to move for Cable")
    ).not.toBeInTheDocument()
    const dispatchQuantity = screen.getByText("4", { exact: true })
    expect(dispatchQuantity.tagName).toBe("BDI")
    expect(dispatchQuantity).toHaveAttribute("dir", "ltr")
    expect(
      screen.getByText(
        "Asked for 4 · Sent 0 · Received 0 · Sent back 0 · Lost 0"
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
    await user.click(await screen.findByRole("button", { name: OPEN_ROW }))
    const sheet = await screen.findByRole("complementary", {
      name: /transfer page/,
    })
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
    await user.click(await screen.findByRole("button", { name: OPEN_ROW }))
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
    // The unconfirmed movement holds its peek open until the identical
    // retry settles it: Close does nothing meanwhile.
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(
      screen.getByRole("complementary", { name: /transfer page/ })
    ).toBeInTheDocument()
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
    // The register's own New (the toolbar's) opens New transfer.
    await user.click(await screen.findByRole("button", { name: "New" }))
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
    // The unconfirmed save locks the sheet, unchanged, for the retry.
    expect(screen.getByLabelText("Note")).toBeDisabled()
    expect(hasRetainedPosting()).toBe(true)
    void router.navigate({ to: "/reports" })
    expect(router.state.location.pathname).toBe("/transfers")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByText(/Draft rejected/)
    expect(screen.getByLabelText("Note")).toBeDisabled()
    // The sheet still closes, without a discard question: the page keeps
    // the request, its leave guard and a Try again of its own.
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "New transfer" })).toBeNull()
    )
    expect(hasRetainedPosting()).toBe(true)
    void router.navigate({ to: "/reports" })
    expect(router.state.location.pathname).toBe("/transfers")
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    await waitFor(() => expect(hasRetainedPosting()).toBe(false))
    expect(attempts).toHaveLength(3)
    expect(attempts[1]).toBe(attempts[0])
    expect(attempts[2]).toBe(attempts[0])
    // A new draft after success is a new operation with a fresh key.
    await user.click(await screen.findByRole("button", { name: "Close" }))
    // The register's own New (the toolbar's) opens New transfer.
    await user.click(await screen.findByRole("button", { name: "New" }))
    await fillDraft(user, "2")
    await user.click(screen.getByRole("button", { name: "Save transfer" }))
    await waitFor(() => expect(attempts).toHaveLength(4))
    expect(JSON.parse(attempts[3]).idempotency_key).not.toBe(
      JSON.parse(attempts[0]).idempotency_key
    )
  })

  it("names a line's device by IMEI and refreshes it, stock and reports after a receive", async () => {
    let deviceReads = 0
    const base = draftTransfer()
    const current = {
      ...base,
      status: "dispatched",
      lines: [{ ...base.lines[0], device_id: "dev-1" }],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        // Only the open transfer's devices are looked up, by id.
        if (input.includes("/api/devices?ids=dev-1")) {
          deviceReads += 1
          return json([
            {
              id: "dev-1",
              identifiers: [
                { identifier_type: "imei", value: "490154203237518" },
              ],
            },
          ])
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
    await user.click(await screen.findByRole("button", { name: OPEN_ROW }))
    await waitFor(() => expect(deviceReads).toBe(1))
    expect(
      await screen.findByText(/Cable · 490154203237518/)
    ).toBeInTheDocument()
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
    const { router } = renderWorkspace()
    const openIt = async () =>
      user.click(await screen.findByRole("button", { name: OPEN_ROW }))
    await openIt()
    await user.type(
      await screen.findByLabelText("Quantity to move for Cable"),
      "1"
    )
    // A link in the agent beside it asks too.
    void router.navigate({ to: "/reports" })
    await user.click(
      await screen.findByRole("button", { name: "Keep editing" })
    )
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(router.state.location.pathname).toBe("/transfers")
    expect(screen.getByLabelText("Quantity to move for Cable")).toHaveValue("1")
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
    // Nothing typed: the move goes ahead without a question.
    void router.navigate({ to: "/reports" })
    await waitFor(() => expect(router.state.location.pathname).toBe("/reports"))
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("asks once when Back or another row takes a typed quantity away, then starts empty", async () => {
    const current = { ...draftTransfer(), status: "dispatched" }
    const other = { ...current, id: "tr-2", note: "second" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method === "POST") throw new Error("Must not move stock")
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/inventory/locations")) return json(LOCATIONS)
        if (input.endsWith("/api/inventory/transfers"))
          return json([current, other])
        if (input.endsWith("/api/inventory/transfers/tr-1"))
          return json(current)
        if (input.endsWith("/api/inventory/transfers/tr-2")) return json(other)
        return json([])
      })
    )
    const user = userEvent.setup()
    const { router } = renderWorkspace("/transfers", true)
    const show = (transfer: string) =>
      act(() => router.navigate({ to: "/transfers", search: { transfer } }))
    const quantity = () => screen.findByLabelText("Quantity to move for Cable")
    const answer = async (name: string) => {
      await user.click(await screen.findByRole("button", { name }))
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    }
    await screen.findAllByRole("button", { name: OPEN_ROW })
    await show("tr-1")
    await user.type(await quantity(), "1")

    act(() => window.history.back())
    await answer("Keep editing")
    expect(await quantity()).toHaveValue("1")
    expect(router.state.location.search).toEqual({ transfer: "tr-1" })

    act(() => window.history.back())
    await answer("Discard")
    await waitFor(() =>
      expect(screen.queryByLabelText("Quantity to move for Cable")).toBeNull()
    )
    // Forward shows the same transfer again: nothing typed comes back.
    act(() => window.history.forward())
    expect(await quantity()).toHaveValue("")

    // Both lines share an id here, so a carried value would show.
    await user.type(await quantity(), "2")
    void router.navigate({
      to: "/transfers",
      search: { transfer: "tr-2" },
      replace: true,
    })
    await answer("Discard")
    expect(router.state.location.search).toEqual({ transfer: "tr-2" })
    expect(await quantity()).toHaveValue("")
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
    // The register's own New (the toolbar's) opens New transfer.
    await user.click(await screen.findByRole("button", { name: "New" }))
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
    await user.click(await screen.findByRole("button", { name: OPEN_ROW }))
    expect(
      await screen.findByText("Draft discarded. No stock was moved.")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Asked for 4 · Sent 0 · Received 0 · Sent back 0 · Lost 0"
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
      await user.click(await screen.findByRole("button", { name: OPEN_ROW }))
      const quantity = await screen.findByLabelText(
        "Quantity to move for Cable"
      )
      expect(quantity).toHaveAttribute(
        "placeholder",
        status === "partially_received" ? "1.25" : "4"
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
    await user.click(await screen.findByRole("button", { name: OPEN_ROW }))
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
      await user.click(await screen.findByRole("button", { name: OPEN_ROW }))
      const page = await screen.findByRole("region", { name: "Transfer" })
      expect(screen.queryByRole("dialog")).toBeNull()
      expect(screen.queryByRole("table", { name: "All transfers" })).toBeNull()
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
    } finally {
      window.localStorage.removeItem("kawave.transfers.sheet-layout")
    }
  })
})
