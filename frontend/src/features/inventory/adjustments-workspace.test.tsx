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
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser } from "@/lib/types"
import type { AdjustmentSearch } from "./adjustment-register-model"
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

function renderWorkspace(
  search?: AdjustmentSearch,
  onSearchChange: (patch: Partial<AdjustmentSearch>) => void = () => {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: TestPostingBoundary })
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/adjustments",
    component: () => (
      <QueryClientProvider client={queryClient}>
        {search ? (
          <AdjustmentsWorkspace
            search={search}
            onSearchChange={onSearchChange}
          />
        ) : (
          <AdjustmentsWorkspace />
        )}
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

const VARIANTS = [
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
]

type User = ReturnType<typeof userEvent.setup>

async function openNewCorrection(user: User) {
  await user.click(screen.getByRole("button", { name: "New correction" }))
  expect(
    await screen.findByRole("dialog", { name: "New stock correction" })
  ).toBeInTheDocument()
}

async function choosePeriod(user: User, name: RegExp = /2026-09/) {
  await user.click(
    await screen.findByRole("combobox", { name: "Accounting period" })
  )
  await user.click(await screen.findByRole("option", { name }))
}

async function chooseItem(user: User, row: number, option: string) {
  await user.click(
    await screen.findByRole("combobox", { name: `Item row ${row}` })
  )
  await user.click(await screen.findByRole("option", { name: option }))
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
    expect(
      screen.getByRole("heading", { name: "Stock corrections" })
    ).toBeInTheDocument()
    expect(screen.getByText("Not permitted")).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("says so when a linked correction is not in the list, on the full page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/adjustments")) return json([])
        if (input.endsWith("/api/inventory/locations")) return json([])
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    window.localStorage.setItem("kawave.adjustments.sheet-layout", "page")
    try {
      renderWorkspace({ adjustment: "adj-missing" })
      const page = await screen.findByRole("region", {
        name: "Stock correction",
      })
      expect(
        await within(page).findByText(
          "This stock correction is not in your saved corrections."
        )
      ).toBeInTheDocument()
      expect(within(page).getByRole("button", { name: "Back" })).toBeVisible()
    } finally {
      window.localStorage.removeItem("kawave.adjustments.sheet-layout")
    }
  })

  it("names the view in its empty state without offering Clear filters", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/inventory/adjustments"))
          return json([
            {
              id: "adj-1",
              reason_code: "found_stock",
              note: "",
              location_id: "loc-main",
              document_id: "doc-1",
              line_count: 1,
              value_total: "12.00",
            },
          ])
        if (input.endsWith("/api/inventory/locations")) return json([])
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    renderWorkspace({ view: "removed" })
    expect(
      await screen.findByRole("heading", { name: "No stock removed yet" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull()
  })

  it("closes an untouched correction at once and asks before discarding a typed one", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method === "POST") throw new Error("Must not save")
        if (input.endsWith("/api/periods/open"))
          return json([
            {
              id: "period-now",
              name: "This year",
              starts_on: "2000-01-01",
              ends_on: "2999-12-31",
              status: "open",
            },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await screen.findByText("No stock corrections yet")
    const sheetGone = () =>
      waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "New stock correction" })
        ).toBeNull()
      )
    // The automatic period, default reason and blank line are not edits.
    await openNewCorrection(user)
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByRole("alertdialog")).toBeNull()
    await sheetGone()

    await openNewCorrection(user)
    await user.type(screen.getByLabelText(/^Note/), "Shelf check")
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard" })
    )
    await sheetGone()
    await openNewCorrection(user)
    expect(screen.getByLabelText(/^Note/)).toHaveValue("")
  })

  it("preselects the period that holds today, else asks for one before saving without sending anything", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method === "POST") throw new Error("Must not save")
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
    await screen.findByText("No stock corrections yet")
    await openNewCorrection(user)
    expect(
      screen.getByRole("combobox", { name: /Location/ })
    ).toHaveTextContent("Main shop")
    // The period that holds today is chosen on its own, so its row stays
    // hidden and Save only asks for what is still missing.
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    expect(
      await screen.findByText("Enter at least one item and quantity change.")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("combobox", { name: "Accounting period" })
    ).toBeNull()
    expect(screen.queryByText(/Choose an open accounting period/)).toBeNull()
    await user.click(screen.getByRole("combobox", { name: "Reason" }))
    await user.click(await screen.findByRole("option", { name: /Other/ }))
    expect(await screen.findByText("Add a note for Other.")).toBeInTheDocument()
    cleanup()

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === "POST") throw new Error("Must not save")
      if (input.endsWith("/api/inventory/adjustments")) return json([])
      if (input.endsWith("/api/periods/open"))
        return json([
          { id: "period-1", name: "September", starts_on: "2026-09-01" },
        ])
      if (input.endsWith("/api/variants")) return json(VARIANTS)
      if (input.endsWith("/api/inventory/locations")) return json([])
      return json({ error: { code: "not_found", message: input } }, 404)
    })
    vi.stubGlobal("fetch", fetchMock)
    renderWorkspace()
    await screen.findByText("No stock corrections yet")
    await openNewCorrection(user)
    // One sheet: no steps, and errors wait for the first save.
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
    await chooseItem(user, 1, "Cable · CAB")
    await user.type(screen.getByLabelText("Quantity change row 1"), "-1")
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    expect(
      await screen.findByText("Choose an open accounting period before saving.")
    ).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.every(([, init]) => init?.method !== "POST")
    ).toBe(true)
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
          return json(
            posts.length === 0
              ? []
              : [
                  {
                    id: "adj-1",
                    reason_code: "damage",
                    note: "two broken units",
                    location_id: "loc-main",
                    document_id: "doc-1",
                    line_count: 1,
                    value_total: "-10.00",
                  },
                ]
          )
        }
        if (input.endsWith("/api/variants")) return json(VARIANTS)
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
    expect(screen.queryByRole("button", { name: "Save correction" })).toBeNull()
    await openNewCorrection(user)
    expect(
      screen.getByText(/Saving changes stock and accounts and can't be undone/)
    ).toBeInTheDocument()

    // In-transit locations are never offered as adjustment locations.
    await user.click(screen.getByRole("combobox", { name: /Location/ }))
    await waitFor(() => {
      expect(screen.queryByRole("option", { name: /TRANSIT-1/ })).toBeNull()
      expect(
        screen.getByRole("option", { name: /User warehouse/ })
      ).toBeInTheDocument()
    })
    await user.click(screen.getByRole("option", { name: /User warehouse/ }))
    await choosePeriod(user)
    await user.click(screen.getByRole("combobox", { name: "Reason" }))
    await user.click(await screen.findByRole("option", { name: "Damage" }))
    await user.type(screen.getByLabelText("Note"), "two broken units")
    await chooseItem(user, 1, "Cable · CAB")
    await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
    expect(screen.getByText(/^1 item ·/)).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Save correction" }))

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
    // The saved correction opens in its sheet, linked to its document.
    const sheet = await screen.findByRole("dialog", { name: "Damage" })
    expect(
      within(sheet).getByRole("link", { name: "Open saved document" })
    ).toHaveAttribute("href", "/documents/doc-1")

    // The next correction starts empty: no old location, reason or period,
    // so closing it untouched never asks to discard.
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Damage" })).toBeNull()
    )
    await openNewCorrection(user)
    expect(
      screen.getByRole("combobox", { name: /Location/ })
    ).not.toHaveTextContent("User warehouse")
    expect(screen.getByRole("combobox", { name: "Reason" })).toHaveTextContent(
      "Counted stock was wrong"
    )
    expect(screen.getByLabelText("Note")).toHaveValue("")
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("opens the saved correction once the save is answered, without the leave guard holding it", async () => {
    const posts: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        if (input.endsWith("/api/inventory/adjustments") && method === "GET")
          return json([])
        if (input.endsWith("/api/variants")) return json(VARIANTS)
        if (input.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        if (input.endsWith("/api/inventory/locations"))
          return json([{ id: "loc-main", code: "MAIN", name: "Main shop" }])
        if (input.endsWith("/api/inventory/adjustments") && method === "POST") {
          posts.push((init?.body as string) ?? "")
          return json(
            {
              id: "adj-1",
              location_id: "loc-main",
              reason_code: "count_correction",
              note: null,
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
    // The route's search change navigates, which the leave guard would block
    // while the save still counted as in flight.
    const opened: { patch: Partial<AdjustmentSearch>; held: boolean }[] = []
    const user = userEvent.setup()
    renderWorkspace({}, (patch) =>
      opened.push({ patch, held: hasRetainedPosting() })
    )
    await screen.findByText("No stock corrections yet")
    await openNewCorrection(user)
    await choosePeriod(user)
    await chooseItem(user, 1, "Cable · CAB")
    await user.type(screen.getByLabelText("Quantity change row 1"), "-1")
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    await waitFor(() =>
      expect(opened).toContainEqual({
        patch: { adjustment: "adj-1" },
        held: false,
      })
    )
    expect(posts).toHaveLength(1)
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
        if (input.endsWith("/api/variants")) return json(VARIANTS)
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
    await openNewCorrection(user)
    await choosePeriod(user)
    await chooseItem(user, 1, "Cable · CAB")
    await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
    await user.click(screen.getByRole("button", { name: "Add another line" }))
    // Second row names a variant but no quantity: saving stops with a
    // plain reason so a partial draft can never reach the server.
    await chooseItem(user, 2, "Charger · CHG")
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    expect(await screen.findByText(/Row 2 is incomplete/)).toBeInTheDocument()
    // Other marks the note required; saving without one stops too.
    await user.click(screen.getByRole("combobox", { name: "Reason" }))
    await user.click(
      await screen.findByRole("option", { name: "Other (note required)" })
    )
    expect(screen.getByLabelText("Note (required)")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    expect(await screen.findByText("Add a note for Other.")).toBeInTheDocument()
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
        if (input.endsWith("/api/variants")) return json(VARIANTS)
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
    await openNewCorrection(user)
    await choosePeriod(user)
    await chooseItem(user, 1, "Cable · CAB")
    await user.type(screen.getByLabelText("Quantity change row 1"), "-4")
    await user.click(screen.getByRole("button", { name: "Add batch" }))
    await user.selectOptions(
      await screen.findByLabelText("Shortage row 1 batch 1"),
      "lot-b"
    )
    await user.type(screen.getByLabelText("Shortage row 1 quantity 1"), "4")
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    const body = JSON.parse(posts[0].body)
    expect(body.lines[0]).toMatchObject({
      variant_id: "variant-q",
      quantity_change: "-4",
      shortage_lots: [{ lot_id: "lot-b", quantity: "4" }],
    })
  })

  it("sends the device and the extra stock's cost and batch with their lines", async () => {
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
            VARIANTS[0],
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
        if (
          input.endsWith("/api/inventory/adjustments") &&
          init?.method === "POST"
        ) {
          posts.push({ body: (init?.body as string) ?? "" })
          return json(
            {
              id: "adj-1",
              location_id: "loc-main",
              reason_code: "count_correction",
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
    await openNewCorrection(user)
    await choosePeriod(user)
    await chooseItem(user, 1, "Phone · PHONE")
    await user.type(screen.getByLabelText("Quantity change row 1"), "-1")
    await user.type(screen.getByLabelText("Device row 1"), "dev-9")
    await user.click(screen.getByRole("button", { name: "Add another line" }))
    await chooseItem(user, 2, "Cable · CAB")
    await user.type(screen.getByLabelText("Quantity change row 2"), "2")
    await user.type(screen.getByLabelText("Unit cost row 2"), "5")
    await user.type(screen.getByLabelText("Supplier batch row 2"), "B-9")
    await user.type(screen.getByLabelText("Batch supplier row 2"), "sup-1")
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    const body = JSON.parse(posts[0].body)
    expect(body.lines).toEqual([
      { variant_id: "variant-s", device_id: "dev-9", quantity_change: "-1" },
      {
        variant_id: "variant-q",
        quantity_change: "2",
        unit_cost: "5",
        supplier_lot_code: "B-9",
        supplier_id: "sup-1",
      },
    ])
  })

  it("retry after a lost response stays retained on a phone", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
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
        if (input.endsWith("/api/variants")) return json(VARIANTS)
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
          // arrives; the retry must replay under the same key, not save
          // a second correction and GL document.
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
    await openNewCorrection(user)
    await choosePeriod(user)
    await chooseItem(user, 1, "Cable · CAB")
    await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    expect(
      await screen.findByText(
        "We couldn't confirm the stock correction was saved"
      )
    ).toBeInTheDocument()
    expect(screen.queryByText("Not saved")).not.toBeInTheDocument()
    // The outcome is unconfirmed: the save may have committed, so the
    // sheet holds open and every field locks while the identical retry
    // stays available.
    expect(screen.getByLabelText("Quantity change row 1")).toBeDisabled()
    expect(screen.getByRole("combobox", { name: "Reason" })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Add another line" })
    ).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Save correction" })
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
      screen.getByRole("button", { name: "Save correction" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    await waitFor(() => expect(attempts).toHaveLength(2))
    // Byte-identical body and key: the retry replays, never double-saves.
    expect(attempts[1]).toBe(attempts[0])
    await waitFor(() => expect(hasRetainedPosting()).toBe(false))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "New stock correction" })
      ).not.toBeInTheDocument()
    )
  })

  it("saves under a new key after a definite rejection", async () => {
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
        if (input.endsWith("/api/variants")) return json([VARIANTS[0]])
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
    await openNewCorrection(user)
    await choosePeriod(user)
    await chooseItem(user, 1, "Cable · CAB")
    await user.type(screen.getByLabelText("Quantity change row 1"), "-2")
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    expect(await screen.findByText("Not saved")).toBeInTheDocument()
    // A definite rejection leaves the sheet open and editable.
    expect(screen.getByLabelText("Quantity change row 1")).toBeEnabled()
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save correction" }))
    await waitFor(() => expect(attempts).toHaveLength(2))
    const first = JSON.parse(attempts[0])
    const second = JSON.parse(attempts[1])
    expect(second.idempotency_key).not.toBe(first.idempotency_key)
    expect(second.lines).toEqual(first.lines)
  })
})
