import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "@/lib/toast"
import { pickCalendarDate } from "@/test/calendar"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser, StocktakeSession, StocktakeSummary } from "@/lib/types"
import { StocktakesWorkspace } from "./stocktakes-workspace"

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

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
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

function summary(overrides: Partial<StocktakeSummary> = {}): StocktakeSummary {
  return {
    id: "stocktake-1",
    location_id: "loc-1",
    location_code: "MAIN",
    location_name: "Current location",
    status: "draft",
    version: 1,
    snapshot_at: "2026-09-20T10:00:00Z",
    note: "Counter check",
    stale: false,
    approval_reason: "",
    posted_document_id: null,
    counted_lines: 0,
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-20T10:00:00Z",
    ...overrides,
  }
}

function detail(overrides: Partial<StocktakeSession> = {}): StocktakeSession {
  return {
    id: "stocktake-1",
    location_id: "loc-1",
    location_code: "MAIN",
    location_name: "Current location",
    status: "draft",
    version: 1,
    snapshot_at: "2026-09-20T10:00:00Z",
    note: "Counter check",
    stale: false,
    recount_required: false,
    approval_reason: "",
    posted_document_id: null,
    posted_at: null,
    lines: [
      {
        id: "variant-q~",
        variant_id: "variant-q",
        sku: "QTY-1",
        variant_name: "Quantity stock",
        product_name: "Counter product",
        tracking_mode: "quantity",
        device_id: null,
        device_status: null,
        device_identifiers: [],
        expected_quantity: "10.0000",
        expected_unit_cost: "5.00",
        expected_value: "50.00",
        counted_quantity: null,
        variance_quantity: null,
        variance_value: null,
        recount_confirmed: false,
      },
    ],
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-20T10:00:00Z",
    ...overrides,
  }
}

/** Presses Apply count in the count sheet's footer once it is available. */
async function confirmApply(user: ReturnType<typeof userEvent.setup>) {
  const apply = screen.getByRole("button", { name: "Apply count" })
  await waitFor(() => expect(apply).toBeEnabled())
  await user.click(apply)
}

/** Closes the count's record sheet and waits for the register. */
async function closeCount(user: ReturnType<typeof userEvent.setup>) {
  const sheet = screen.getByRole("dialog", { name: "Counter check" })
  await user.click(within(sheet).getByRole("button", { name: "Close" }))
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Counter check" })
    ).not.toBeInTheDocument()
  )
}

/**
 * Opens a count from the register: its peek first, then Continue
 * counting (View stock count once applied) into the count itself.
 */
async function openCount(user: ReturnType<typeof userEvent.setup>, index = 0) {
  const links = await screen.findAllByRole("button", {
    name: /^Open (Counter check|Second draft)/,
  })
  await user.click(links[index])
  const next = await screen.findByRole("button", {
    name: /^(Continue counting|View stock count)$/,
  })
  await waitFor(() => expect(next).toBeEnabled())
  await user.click(next)
}

/** Only a real history asks before Back; a memory one just goes. */
let addressHistory: ReturnType<typeof createBrowserHistory> | undefined
function browserHistory(path: string) {
  window.history.replaceState(null, "", path)
  addressHistory = createBrowserHistory()
  return addressHistory
}

/** `addressed` keeps the open count in the address, as the route does. */
function renderWorkspace(addressed = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute()
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/stocktakes",
    validateSearch: (
      search: Record<string, unknown>
    ): { stocktake?: string } => ({
      stocktake:
        typeof search.stocktake === "string" ? search.stocktake : undefined,
    }),
    component: function StocktakesPage() {
      const search = pageRoute.useSearch()
      return (
        <QueryClientProvider client={queryClient}>
          <StocktakesWorkspace
            {...(addressed && {
              search,
              onSearchChange: (patch) =>
                void router.navigate({
                  to: "/stocktakes",
                  search: { stocktake: patch.stocktake },
                  replace: true,
                }),
            })}
          />
        </QueryClientProvider>
      )
    },
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: addressed
      ? browserHistory("/stocktakes")
      : createMemoryHistory({ initialEntries: ["/stocktakes"] }),
  })
  return Object.assign(render(<RouterProvider router={router} />), { router })
}

describe("StocktakesWorkspace", () => {
  it("keeps focus throughout decimal typing and submits exact count before save resolves", async () => {
    const puts: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method === "PUT") {
          puts.push(init.body as string)
          return new Promise<Response>(() => {})
        }
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(detail())
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    const count = await screen.findByLabelText(
      "Counted quantity for Counter product · Quantity stock (QTY-1)"
    )
    await user.click(count)
    await user.keyboard("12.375")
    expect(count).toHaveFocus()
    expect(count).toHaveValue("12.375")
    expect(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      )
    ).toBe(count)
    await user.click(screen.getByRole("button", { name: "Save counts" }))
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(JSON.parse(puts[0]).lines).toEqual([
      { variant_id: "variant-q", device_id: null, counted_quantity: "12.375" },
    ])
    expect(count).toHaveValue("12.375")
  })

  it("keeps the count locked while applying, then shows it applied", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const saved = detail({
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "8",
          variance_quantity: "-2",
        },
        {
          ...detail().lines[0],
          id: "variant-2~",
          variant_id: "variant-2",
          sku: "QTY-2",
          variant_name: "Spare stock",
          counted_quantity: "11",
          variance_quantity: "1",
        },
      ],
    })
    const next = { ...saved, id: "stocktake-2" }
    const applied = {
      ...saved,
      posted_at: "2026-09-20T11:00:00Z",
      posted_document_id: "posted-a",
    }
    let resolveApproval!: (response: Response) => void
    const approvals: string[] = []
    const puts: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/approve")) {
          approvals.push(input)
          return new Promise<Response>((resolve) => {
            resolveApproval = resolve
          })
        }
        if (init?.method === "PUT") {
          puts.push(init.body as string)
          return new Promise<Response>(() => {})
        }
        if (input.endsWith("/api/stocktakes"))
          return json([summary(), summary({ id: "stocktake-2" })])
        if (input.endsWith("/api/stocktakes/stocktake-1"))
          return json(approvals.length > 0 ? applied : saved)
        if (input.endsWith("/api/stocktakes/stocktake-2")) return json(next)
        if (input.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    await user.click(
      await screen.findByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await confirmApply(user)
    await waitFor(() => expect(approvals).toHaveLength(1))
    // Applying cannot be dismissed or pressed twice while it is pending.
    const sheet = screen.getByRole("dialog", { name: "Counter check" })
    expect(
      within(sheet).getByRole("button", { name: /Applying…/ })
    ).toBeDisabled()
    expect(
      within(sheet).queryByRole("button", { name: "Close" })
    ).not.toBeInTheDocument()
    resolveApproval(json(applied))
    // The sheet stays on the applied count, with nothing left to apply.
    expect((await within(sheet).findAllByText(/^Applied/))[0]).toBeVisible()
    expect(
      within(sheet).queryByRole("button", { name: "Apply count" })
    ).not.toBeInTheDocument()
    expect(approvals).toHaveLength(1)
    expect(puts).toHaveLength(0)
  })

  it("keeps an unsaved count blocked after selecting the current draft", async () => {
    const edited = "9"
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const saved = detail({
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "8",
          variance_quantity: "-2",
        },
      ],
    })
    const approvals: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/approve")) {
          approvals.push(init?.body)
          return json(saved)
        }
        if (input.endsWith("/api/stocktakes"))
          return json([summary({ counted_lines: 1 })])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(saved)
        if (input.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    const count = await screen.findByLabelText(
      "Counted quantity for Counter product · Quantity stock (QTY-1)"
    )
    expect(count).toHaveValue("8")
    await user.clear(count)
    await user.type(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      ),
      edited
    )
    // Closing with an unsaved entry asks first; Keep editing keeps it.
    const sheet = screen.getByRole("dialog", { name: "Counter check" })
    await user.click(within(sheet).getByRole("button", { name: "Close" }))
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Keep editing" })
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    expect(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      )
    ).toHaveValue(edited)
    const approve = screen.getByRole("button", { name: "Apply count" })
    expect(approve).toBeDisabled()
    await user.click(approve)
    expect(approvals).toHaveLength(0)
  })

  it("asks once when browser Back would drop a typed count, then starts from the saved one", async () => {
    const saved = detail({
      lines: [{ ...detail().lines[0], counted_quantity: "8" }],
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/stocktakes"))
          return json([summary({ counted_lines: 1 })])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(saved)
        return json([])
      })
    )
    const user = userEvent.setup()
    const { router } = renderWorkspace(true)
    const name = "Counted quantity for Counter product · Quantity stock (QTY-1)"
    const startCounting = async () => {
      const next = await screen.findByRole("button", {
        name: "Continue counting",
      })
      await waitFor(() => expect(next).toBeEnabled())
      await user.click(next)
      return screen.findByLabelText(name)
    }
    await screen.findAllByRole("button", { name: /^Open Counter check/ })
    await act(() =>
      router.navigate({
        to: "/stocktakes",
        search: { stocktake: "stocktake-1" },
      })
    )
    const count = await startCounting()
    await user.clear(count)
    await user.type(screen.getByLabelText(name), "9")

    act(() => window.history.back())
    await user.click(
      await screen.findByRole("button", { name: "Keep editing" })
    )
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(screen.getByLabelText(name)).toHaveValue("9")

    act(() => window.history.back())
    await user.click(await screen.findByRole("button", { name: "Discard" }))
    await waitFor(() => expect(screen.queryByLabelText(name)).toBeNull())
    expect(screen.queryByRole("alertdialog")).toBeNull()

    act(() => window.history.forward())
    expect(await startCounting()).toHaveValue("8")
  })

  it("closes without asking when a typed count is set back to the saved one", async () => {
    const saved = detail({
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "8.0000",
          variance_quantity: "-2.0000",
        },
      ],
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/stocktakes"))
          return json([summary({ counted_lines: 1 })])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(saved)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    const label =
      "Counted quantity for Counter product · Quantity stock (QTY-1)"
    await user.clear(await screen.findByLabelText(label))
    await user.type(screen.getByLabelText(label), "9")
    await user.clear(screen.getByLabelText(label))
    await user.type(screen.getByLabelText(label), "8")
    await closeCount(user)
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("rejects a cleared saved count even when another row has an entered count", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const saved = detail({
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "8",
          variance_quantity: "-2",
        },
        {
          ...detail().lines[0],
          id: "variant-2~",
          variant_id: "variant-2",
          sku: "QTY-2",
          variant_name: "Spare stock",
        },
      ],
    })
    const puts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method === "PUT") {
          puts.push(init.body)
          return json(saved)
        }
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(saved)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    await user.clear(
      await screen.findByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      )
    )
    await user.type(
      screen.getByLabelText(
        "Counted quantity for Counter product · Spare stock (QTY-2)"
      ),
      "9"
    )
    await user.click(screen.getByRole("button", { name: "Save counts" }))
    expect(
      await screen.findByText(
        "Enter a count for every edited row before saving."
      )
    ).toBeInTheDocument()
    expect(puts).toHaveLength(0)
    expect(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      )
    ).toHaveValue("")
    expect(
      screen.getByLabelText(
        "Counted quantity for Counter product · Spare stock (QTY-2)"
      )
    ).toHaveValue("9")
    expect(screen.getByRole("button", { name: "Apply count" })).toBeDisabled()
    await user.type(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      ),
      "0"
    )
    await user.click(screen.getByRole("button", { name: "Save counts" }))
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(JSON.parse(puts[0] as string).lines).toEqual([
      { variant_id: "variant-q", device_id: null, counted_quantity: "0" },
      { variant_id: "variant-2", device_id: null, counted_quantity: "9" },
    ])
  })

  it("clears all approval facts when creating another draft with overlapping variants", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const saved = detail({
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "8",
          variance_quantity: "-2",
        },
        {
          ...detail().lines[0],
          id: "variant-2~",
          variant_id: "variant-2",
          sku: "QTY-2",
          variant_name: "Spare stock",
          counted_quantity: "11",
          variance_quantity: "1",
        },
      ],
    })
    const next = { ...saved, id: "stocktake-2", note: "Second draft" }
    const approvals: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/approve")) {
          approvals.push(init?.body)
          return json(next)
        }
        if (input.endsWith("/api/stocktakes"))
          return json(init?.method === "POST" ? next : [summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(saved)
        if (input.endsWith("/api/stocktakes/stocktake-2")) return json(next)
        if (input.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    await user.type(await screen.findByLabelText(/Note/), "Old approval")
    await user.type(screen.getByLabelText("Cost of each (optional)"), "4.00")
    await user.type(screen.getByLabelText("Batch number (optional)"), "OLD-LOT")
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("combobox", { name: "Reason" }))
    await user.click(await screen.findByRole("option", { name: "Damage" }))
    await user.click(screen.getByRole("button", { name: "Add batch" }))
    await user.type(
      screen.getByLabelText(
        "Shortage of Counter product · Quantity stock quantity 1"
      ),
      "2"
    )
    await closeCount(user)
    // The register toolbar's New opens Start stock count.
    await user.click(screen.getByRole("button", { name: "New" }))
    const start = await screen.findByRole("dialog", {
      name: "Start stock count",
    })
    expect(within(start).getByText("No stock changes yet")).toBeInTheDocument()
    await user.click(within(start).getByRole("button", { name: "Start count" }))
    await screen.findByRole("dialog", { name: "Second draft" })
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Start stock count" })
      ).not.toBeInTheDocument()
    )
    await waitFor(() => expect(screen.getByLabelText(/Note/)).toHaveValue(""))
    expect(screen.getByLabelText("Cost of each (optional)")).toHaveValue("")
    expect(screen.getByLabelText("Batch number (optional)")).toHaveValue("")
    expect(screen.getByRole("combobox", { name: "Reason" })).toHaveTextContent(
      "Counted stock was wrong"
    )
    expect(
      screen.queryByLabelText(
        "Shortage of Counter product · Quantity stock quantity 1"
      )
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Apply count" })
    ).toHaveAccessibleDescription(
      "Choose an accounting period before applying."
    )
    expect(approvals).toHaveLength(0)
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await confirmApply(user)
    await waitFor(() => expect(approvals).toHaveLength(1))
    const payload = JSON.parse(approvals[0] as string)
    expect(payload.reason_code).toBe("count_correction")
    expect(payload.surplus_costs).toBeUndefined()
    expect(payload.shortage_lots).toBeUndefined()
    expect(payload.note).toBeUndefined()
  })

  it("sends the extra stock cost and batch facts for the named item", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const posts: { body: string }[] = []
    const counted = detail({
      lines: [
        {
          ...detail().lines[0],
          expected_quantity: "0",
          counted_quantity: "1",
          variance_quantity: "1",
        },
      ],
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(counted)
        if (input.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        if (input.endsWith("/api/parties"))
          return json([
            {
              id: "supplier-1",
              display_name: "Gulf Traders",
              is_customer: false,
              is_supplier: true,
              notes: "",
            },
            {
              id: "customer-1",
              display_name: "Walk-in Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
            },
          ])
        if (input.endsWith("/api/stocktakes/stocktake-1/approve")) {
          posts.push({ body: init?.body as string })
          return json(counted)
        }
        return json([], 200)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    const section = await screen.findByRole("region", {
      name: "Cost of extra stock",
    })
    expect(
      within(section).getByRole("group", {
        name: "Counter product · Quantity stock",
      })
    ).toBeInTheDocument()
    const cost = within(section).getByLabelText("Cost of each (optional)")
    await user.type(cost, "4.00")
    await user.type(
      within(section).getByLabelText("Batch number (optional)"),
      "LOT-REAL"
    )
    await pickCalendarDate(
      user,
      within(section).getByLabelText("Expiry date (optional)"),
      "2027-01-31"
    )
    await user.click(
      within(section).getByRole("combobox", { name: "Supplier (optional)" })
    )
    expect(
      screen.queryByRole("option", { name: "Walk-in Customer" })
    ).not.toBeInTheDocument()
    await user.click(
      await screen.findByRole("option", { name: "Gulf Traders" })
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await confirmApply(user)
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(JSON.parse(posts[0].body).surplus_costs).toEqual([
      {
        variant_id: "variant-q",
        unit_cost: "4.00",
        supplier_lot_code: "LOT-REAL",
        expiry_date: "2027-01-31",
        supplier_id: "supplier-1",
      },
    ])
  })

  it("names a counted device by the IMEI its count line carries", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const urls: string[] = []
    const withDevice = detail({
      lines: [
        {
          ...detail().lines[0],
          id: "variant-phone~device-1",
          variant_id: "variant-phone",
          tracking_mode: "serialized",
          device_id: "device-1",
          device_status: "available",
          device_identifiers: ["490154203237518"],
          expected_quantity: "1.0000",
        },
      ],
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        urls.push(input)
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1"))
          return json(withDevice)
        return json([])
      })
    )
    renderWorkspace()
    await openCount(userEvent.setup())

    expect(
      (await screen.findAllByText(/490154203237518/)).length
    ).toBeGreaterThan(0)
    expect(urls.some((url) => url.includes("/api/devices"))).toBe(false)
  })

  it("asks for extra stock costs only for extra quantity stock, before sending batch facts", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    // A shortage and an extra device never ask for a cost.
    for (const line of [
      { counted_quantity: "8", variance_quantity: "-2" },
      {
        id: "variant-phone~device-1",
        variant_id: "variant-phone",
        tracking_mode: "serialized" as const,
        device_id: "device-1",
        device_status: "available",
        expected_quantity: "0.0000",
        counted_quantity: "1",
        variance_quantity: "1",
      },
    ]) {
      const noCost = detail({ lines: [{ ...detail().lines[0], ...line }] })
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          if (input.endsWith("/api/stocktakes")) return json([summary()])
          if (input.endsWith("/api/stocktakes/stocktake-1")) return json(noCost)
          return json([])
        })
      )
      renderWorkspace()
      await openCount(userEvent.setup())
      expect(
        await screen.findByRole("button", { name: "Apply count" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("region", { name: "Cost of extra stock" })
      ).not.toBeInTheDocument()
      cleanup()
    }

    const posts: unknown[] = []
    const counted = detail({
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "11",
          variance_quantity: "1",
        },
      ],
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(counted)
        if (input.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        if (input.endsWith("/approve")) {
          posts.push(init?.body)
          return json(counted)
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    await user.type(
      await screen.findByLabelText("Batch number (optional)"),
      "LOT-1"
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await confirmApply(user)
    expect(
      await screen.findByText(
        "Enter the cost of each extra Counter product · Quantity stock, or clear its batch number, expiry date and supplier."
      )
    ).toBeInTheDocument()
    expect(posts).toHaveLength(0)
  })

  it("requires saving dirty counts and refreshed variance review before approval", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const approvals: unknown[] = []
    let saved = detail({
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "8",
          variance_quantity: "-2",
        },
      ],
    })
    let finishSave: (() => void) | undefined
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(saved)
        if (input.endsWith("/api/periods/open"))
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        if (input.endsWith("/counts")) {
          await new Promise<void>((resolve) => {
            finishSave = resolve
          })
          saved = detail({
            version: 2,
            lines: [
              {
                ...detail().lines[0],
                counted_quantity: "10",
                variance_quantity: "0",
              },
            ],
          })
          return json(saved)
        }
        if (input.endsWith("/approve")) {
          approvals.push(init?.body)
          return json(saved)
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    await screen.findByLabelText(
      "Counted quantity for Counter product · Quantity stock (QTY-1)"
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.clear(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      )
    )
    await user.type(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      ),
      "10"
    )
    const approve = screen.getByRole("button", { name: "Apply count" })
    expect(approve).toBeDisabled()
    await user.click(approve)
    expect(approvals).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: /Save counts/ }))
    await waitFor(() => expect(finishSave).toBeDefined())
    expect(approve).toBeDisabled()
    await user.click(approve)
    expect(approvals).toHaveLength(0)
    finishSave?.()
    await waitFor(() => expect(approve).toBeEnabled())
    expect(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      )
    ).toHaveValue("10")
    await confirmApply(user)
    await waitFor(() => expect(approvals).toHaveLength(1))
    expect(JSON.parse(approvals[0] as string).expected_version).toBe(2)
  })

  it("blocks cashiers without calling the API", async () => {
    authMock.user = { id: "u3", username: "till", role: "cashier" }
    const fetchMock = vi.fn(async () => json([]))
    vi.stubGlobal("fetch", fetchMock)
    renderWorkspace()
    expect(await screen.findByText("Not permitted")).toBeInTheDocument()
    expect(
      screen.getByText(/can't view or start stock counts/)
    ).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("starts a draft at the current location and opens the snapshot", async () => {
    const seen: { method: string; url: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        seen.push({ method: init?.method ?? "GET", url: input })
        if (
          input.endsWith("/api/stocktakes") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return json([summary()])
        }
        if (input.endsWith("/api/stocktakes") && init?.method === "POST") {
          return json(detail(), 201)
        }
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(detail())
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect(
      await screen.findByRole("button", { name: /^Open Counter check/ })
    ).toBeInTheDocument()

    await openCount(user)
    expect(
      await screen.findByText("Stock count at Current location")
    ).toBeInTheDocument()

    await waitFor(() => {
      expect(
        seen.some(
          (request) =>
            request.method === "GET" &&
            request.url.endsWith("/api/stocktakes/stocktake-1")
        )
      ).toBe(true)
    })
  })

  it("refuses an empty save, then submits only entered counts and never synthesizes confirmation", async () => {
    const puts: { body: string }[] = []
    const twoLines = detail({
      stale: true,
      lines: [
        { ...detail().lines[0] },
        {
          ...detail().lines[0],
          id: "variant-r~",
          variant_id: "variant-r",
          sku: "QTY-2",
        },
      ],
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/stocktakes"))
          return json([summary({ stale: true })])
        if (
          input.endsWith("/api/stocktakes/stocktake-1") &&
          (init?.method ?? "GET") === "GET"
        ) {
          return json(twoLines)
        }
        if (
          input.endsWith("/api/stocktakes/stocktake-1/counts") &&
          init?.method === "PUT"
        ) {
          puts.push({ body: (init?.body as string | undefined) ?? "" })
          return json(twoLines)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    await screen.findByText("Stock changed since the count started")

    // Nothing entered: nothing is sent.
    await user.click(screen.getByRole("button", { name: /Save counts/ }))
    expect(
      await screen.findByText(/Enter at least one count/)
    ).toBeInTheDocument()
    expect(puts).toHaveLength(0)

    // Touch only the first row; the untouched row must not be submitted.
    await user.type(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      ),
      "9"
    )
    await user.click(screen.getByRole("button", { name: /Save counts/ }))
    await waitFor(() => expect(puts).toHaveLength(1))
    const first = JSON.parse(puts[0].body)
    expect(first.lines).toHaveLength(1)
    expect(first.lines[0]).toMatchObject({
      variant_id: "variant-q",
      counted_quantity: "9",
    })
    expect(first.recount_confirmed).toBe(false)

    // Explicit checkbox state is forwarded verbatim, never forced true.
    await user.type(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      ),
      "9"
    )
    await user.click(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    )
    await user.click(screen.getByRole("button", { name: /Save counts/ }))
    await waitFor(() => expect(puts).toHaveLength(2))
    expect(JSON.parse(puts[1].body).recount_confirmed).toBe(true)
    expect(JSON.parse(puts[1].body).lines).toHaveLength(1)
  })

  it("cancels rebase without losing entries, then sends the captured version and keeps entries when rejected", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const saved = detail({
      stale: true,
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "8",
          variance_quantity: "-2",
        },
        {
          ...detail().lines[0],
          id: "variant-other~",
          variant_id: "variant-other",
          sku: "QTY-9",
          variant_name: "Other stock",
          variance_quantity: "1",
        },
      ],
    })
    const rebases: { url: string; body: string }[] = []
    let rejectRebase!: (response: Response) => void
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/rebase")) {
          rebases.push({ url: input, body: init?.body as string })
          return new Promise<Response>((resolve) => {
            rejectRebase = resolve
          })
        }
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(saved)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    const count = await screen.findByLabelText(
      "Counted quantity for Counter product · Quantity stock (QTY-1)"
    )
    await user.clear(count)
    await user.type(count, "9.375")
    await user.type(
      screen.getByLabelText(
        "Counted quantity for Counter product · Other stock (QTY-9)"
      ),
      "0"
    )
    await user.click(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    )
    await user.type(screen.getByLabelText(/Note/), "Keep this review")
    await user.type(screen.getByLabelText("Cost of each (optional)"), "4.00")
    await user.click(screen.getByRole("button", { name: "Add batch" }))
    await user.type(
      screen.getByLabelText(
        "Shortage of Counter product · Quantity stock quantity 1"
      ),
      "2"
    )

    await user.click(screen.getByRole("button", { name: "Refresh count" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(
      within(dialog).getByText(/Saved counts are kept/)
    ).toBeInTheDocument()
    let finishExitAnimation!: () => void
    const exitAnimation = new Promise<void>((resolve) => {
      finishExitAnimation = resolve
    })
    // Base UI waits for Web Animations before unmounting the popup. Hold the
    // installed primitive's exit lifecycle open to inspect its mounted text.
    vi.stubGlobal("BASE_UI_ANIMATIONS_DISABLED", false)
    Object.defineProperty(dialog, "getAnimations", {
      configurable: true,
      value: () => [{ finished: exitAnimation }],
    })
    const description = within(dialog).getByText(
      /Refreshing the count discards/
    )
    expect(description).toHaveTextContent("Refreshing the count discards")
    expect(rebases).toHaveLength(0)
    await user.click(
      within(dialog).getByRole("button", { name: "Keep editing" })
    )
    await waitFor(() => expect(dialog).toHaveAttribute("data-closed"))
    expect(dialog).toBeInTheDocument()
    expect(
      within(dialog).getByText(/Refreshing the count discards/)
    ).toHaveTextContent("Refreshing the count discards")
    await act(async () => finishExitAnimation())
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    )
    expect(count).toHaveValue("9.375")
    expect(
      screen.getByLabelText(
        "Counted quantity for Counter product · Other stock (QTY-9)"
      )
    ).toHaveValue("0")
    expect(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    ).toBeChecked()
    expect(screen.getByLabelText(/Note/)).toHaveValue("Keep this review")
    expect(screen.getByLabelText("Cost of each (optional)")).toHaveValue("4.00")
    expect(
      screen.getByLabelText(
        "Shortage of Counter product · Quantity stock quantity 1"
      )
    ).toHaveValue("2")
    expect(rebases).toHaveLength(0)

    // Confirming sends the version the entries were made against; a
    // rejection keeps every entry.
    await user.click(screen.getByRole("button", { name: "Refresh count" }))
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Discard unsaved counts and refresh",
      })
    )
    await waitFor(() => expect(rebases).toHaveLength(1))
    expect(rebases[0].url).toMatch(/\/stocktake-1\/rebase$/)
    expect(JSON.parse(rebases[0].body)).toEqual({ expected_version: 1 })
    expect(screen.getByRole("button", { name: "Refreshing" })).toBeDisabled()
    expect(count).toBeDisabled()
    rejectRebase(
      json(
        {
          error: {
            code: "conflict",
            message: "Snapshot changed; review and try again.",
          },
        },
        409
      )
    )
    expect(
      await screen.findByText("Snapshot changed; review and try again.")
    ).toBeInTheDocument()
    expect(count).toHaveValue("9.375")
    expect(count).toBeEnabled()
    expect(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    ).toBeChecked()
    expect(rebases).toHaveLength(1)
  })

  it("discards only unsaved counts after success and shows saved counts requiring recount", async () => {
    const success = vi.spyOn(toast, "success")
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const saved = detail({
      stale: true,
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "8.0000",
          variance_quantity: "-2.0000",
          recount_confirmed: true,
        },
        {
          ...detail().lines[0],
          id: "variant-other~",
          variant_id: "variant-other",
          sku: "QTY-9",
          variant_name: "Other stock",
          variance_quantity: "1",
        },
      ],
    })
    const refreshed = detail({
      version: 2,
      recount_required: true,
      lines: saved.lines.map((line) => ({
        ...line,
        expected_quantity: "11.0000",
        recount_confirmed: false,
      })),
    })
    let current = saved
    const mutations: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          mutations.push(input)
          current = refreshed
          return json(refreshed)
        }
        if (input.endsWith("/api/stocktakes"))
          return json([summary({ version: current.version })])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(current)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    const count = await screen.findByLabelText(
      "Counted quantity for Counter product · Quantity stock (QTY-1)"
    )
    await user.clear(count)
    await user.type(count, "9.375")
    await user.type(
      screen.getByLabelText(
        "Counted quantity for Counter product · Other stock (QTY-9)"
      ),
      "0"
    )
    await user.click(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    )
    await user.type(screen.getByLabelText(/Note/), "Review facts")
    await user.type(screen.getByLabelText("Cost of each (optional)"), "4.00")
    await user.click(screen.getByRole("button", { name: "Refresh count" }))
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Discard unsaved counts and refresh",
      })
    )
    expect(
      await screen.findByText("Count again before saving")
    ).toBeInTheDocument()
    expect(success).toHaveBeenCalledWith("Count refreshed.")
    success.mockRestore()
    expect(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      )
    ).toHaveValue("8.0000")
    expect(
      screen.getByLabelText(
        "Counted quantity for Counter product · Other stock (QTY-9)"
      )
    ).toHaveValue("")
    expect(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    ).not.toBeChecked()
    expect(screen.getByLabelText(/Note/)).toHaveValue("Review facts")
    expect(screen.getByLabelText("Cost of each (optional)")).toHaveValue("4.00")
    expect(mutations).toHaveLength(1)
    expect(mutations[0]).toMatch(/\/rebase$/)
  })

  it("keeps the captured version and blocks saving dirty edits after a remote refresh", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    let current = detail({ stale: true })
    const rebases: string[] = []
    const puts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/rebase")) {
          rebases.push(init?.body as string)
          return json(
            {
              error: { code: "conflict", message: "Snapshot version changed." },
            },
            409
          )
        }
        if (input.endsWith("/api/stocktakes/stocktake-1/counts")) {
          puts.push(init?.body)
          return json(current)
        }
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(current)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openCount(user)
    await user.type(
      await screen.findByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      ),
      "9.375"
    )
    const recounted = {
      name: "I counted again after stock changed",
    }
    await user.click(screen.getByRole("checkbox", recounted))
    expect(screen.getByRole("checkbox", recounted)).toBeChecked()
    await user.click(screen.getByRole("button", { name: "Refresh count" }))
    const dialog = await screen.findByRole("alertdialog")
    // A reconnect refetch picks up another operator's save: version 1 → 2.
    current = detail({ version: 2, stale: true, recount_required: true })
    window.dispatchEvent(new Event("offline"))
    window.dispatchEvent(new Event("online"))
    await waitFor(() =>
      expect(
        screen.getByText("Draft updated while editing")
      ).toBeInTheDocument()
    )
    expect(
      within(dialog).getByText(/Refreshing the count discards/)
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", {
        name: "Discard unsaved counts and refresh",
      })
    )
    expect(
      await screen.findByText("Snapshot version changed.")
    ).toBeInTheDocument()
    expect(rebases).toHaveLength(1)
    expect(JSON.parse(rebases[0])).toEqual({ expected_version: 1 })
    expect(
      screen.getByLabelText(
        "Counted quantity for Counter product · Quantity stock (QTY-1)"
      )
    ).toHaveValue("9.375")
    // The newer draft revokes the pending confirmation and blocks saving.
    expect(screen.getByRole("checkbox", recounted)).not.toBeChecked()
    expect(screen.getByRole("button", { name: "Apply count" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: /Save counts/ }))
    expect(
      await screen.findByText(/changed while you were editing/)
    ).toBeInTheDocument()
    expect(puts).toHaveLength(0)
  })

  it("flags a stale snapshot and refreshes directly when nothing is unsaved", async () => {
    const rebases: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/rebase")) {
          rebases.push(init?.body as string)
          return json(detail({ version: 2 }))
        }
        if (input.endsWith("/api/stocktakes"))
          return json([summary({ stale: true })])
        if (input.endsWith("/api/stocktakes/stocktake-1"))
          return json(detail({ stale: true, recount_required: true }))
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect((await screen.findAllByText("Out of date"))[0]).toBeInTheDocument()
    await openCount(user)
    expect(
      await screen.findByText("Stock changed since the count started")
    ).toBeInTheDocument()
    await user.click(
      await screen.findByRole("button", { name: "Refresh count" })
    )
    await waitFor(() => expect(rebases).toHaveLength(1))
    expect(JSON.parse(rebases[0])).toEqual({ expected_version: 1 })
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })
})
