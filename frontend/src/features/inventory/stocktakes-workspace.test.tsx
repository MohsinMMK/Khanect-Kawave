import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser, StocktakeSession, StocktakeSummary } from "@/lib/types"
import { StocktakesWorkspace } from "./stocktakes-workspace"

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

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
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

function renderWorkspace() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute()
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/stocktakes",
    component: () => (
      <QueryClientProvider client={queryClient}>
        <StocktakesWorkspace />
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: createMemoryHistory({ initialEntries: ["/stocktakes"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("StocktakesWorkspace", () => {
  it("opens approved zero-variance sessions as read-only despite raw draft and stale flags", async () => {
    authMock.user.role = "owner"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/stocktakes"))
          return json([
            summary({
              approval_reason: "count_correction",
              stale: true,
            }),
          ])
        if (input.endsWith("/api/stocktakes/stocktake-1"))
          return json(
            detail({
              approval_reason: "count_correction",
              posted_at: "2026-09-20T11:00:00Z",
              stale: true,
              recount_required: true,
            })
          )
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(
      await screen.findByRole("button", {
        name: "View stock count details for Counter check · MAIN",
      })
    )
    await user.click(
      await screen.findByRole("button", { name: "View stock count" })
    )
    expect(
      await screen.findByText("Applied at MAIN · Current location")
    ).toBeInTheDocument()
    expect(
      screen.getByLabelText("Counted quantity for variant-q~")
    ).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Save counts (stock unchanged)" })
    ).toBeDisabled()
    expect(screen.getByRole("button", { name: "Refresh count" })).toBeDisabled()
    expect(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    ).toHaveAttribute("aria-disabled", "true")
    expect(
      screen.queryByText("Stock changed since the count started")
    ).toBeNull()
    expect(screen.queryByText("Count again before saving")).toBeNull()
    expect(screen.queryByRole("region", { name: "Apply count" })).toBeNull()
  })

  it("opens session details in a bottom drawer and continues to counting", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(detail())
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()

    await user.click(
      await screen.findByRole("button", {
        name: "View stock count details for Counter check · MAIN",
      })
    )
    expect(
      await screen.findByRole("button", { name: "Close stock count details" })
    ).toBeInTheDocument()
    expect(screen.getByText("0 / 1 lines")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Continue counting" }))
    expect(
      await screen.findByLabelText("Counted quantity for variant-q~")
    ).toBeInTheDocument()
  })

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
    await user.click(await screen.findByRole("button", { name: "Open" }))
    const count = await screen.findByLabelText(
      "Counted quantity for variant-q~"
    )
    await user.click(count)
    await user.keyboard("12.375")
    expect(count).toHaveFocus()
    expect(count).toHaveValue("12.375")
    expect(screen.getByLabelText("Counted quantity for variant-q~")).toBe(count)
    await user.click(
      screen.getByRole("button", { name: "Save counts (stock unchanged)" })
    )
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(JSON.parse(puts[0]).lines).toEqual([
      { variant_id: "variant-q", device_id: null, counted_quantity: "12.375" },
    ])
    expect(count).toHaveValue("12.375")
  })

  it("keeps draft B edits and approval facts when draft A approval resolves late", async () => {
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
          variant_name: "Spare stock",
          counted_quantity: "11",
          variance_quantity: "1",
        },
      ],
    })
    const next = { ...saved, id: "stocktake-2" }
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
    await user.click(
      (await screen.findAllByRole("button", { name: "Open" }))[0]
    )
    await user.click(
      await screen.findByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("button", { name: "Apply count" }))
    await waitFor(() => expect(approvals).toHaveLength(1))
    await user.click(screen.getByRole("button", { name: "Open" }))
    const count = await screen.findByLabelText(
      "Counted quantity for variant-q~"
    )
    await user.clear(count)
    await user.type(count, "12.375")
    await user.type(screen.getByLabelText(/Note/), "B facts")
    await user.type(screen.getByLabelText("Cost of each (optional)"), "4.00")
    await user.type(screen.getByLabelText("Batch number (optional)"), "B-LOT")
    await user.click(screen.getByRole("button", { name: "Add batch" }))
    await user.type(
      screen.getByLabelText(
        "Shortage of Counter product · Quantity stock quantity 1"
      ),
      "2"
    )
    resolveApproval(
      json({
        ...saved,
        posted_at: "2026-09-20T11:00:00Z",
        posted_document_id: "posted-a",
      })
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Apply count" })).toBeDisabled()
    )
    expect(
      screen.getByLabelText("Counted quantity for variant-q~")
    ).toHaveValue("12.375")
    expect(screen.getByLabelText(/Note/)).toHaveValue("B facts")
    expect(screen.getByLabelText("Cost of each (optional)")).toHaveValue("4.00")
    expect(screen.getByLabelText("Batch number (optional)")).toHaveValue(
      "B-LOT"
    )
    expect(
      screen.getByLabelText(
        "Shortage of Counter product · Quantity stock quantity 1"
      )
    ).toHaveValue("2")
    expect(screen.getByRole("button", { name: "Apply count" })).toBeDisabled()
    await user.click(
      screen.getByRole("button", { name: "Save counts (stock unchanged)" })
    )
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(JSON.parse(puts[0]).lines[0].counted_quantity).toBe("12.375")
  })

  it.each(["", "9"])(
    "keeps unsaved count %j blocked after selecting the current draft",
    async (edited) => {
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
      await user.click(await screen.findByRole("button", { name: "Open" }))
      const count = await screen.findByLabelText(
        "Counted quantity for variant-q~"
      )
      expect(count).toHaveValue("8")
      await user.clear(count)
      if (edited)
        await user.type(
          screen.getByLabelText("Counted quantity for variant-q~"),
          edited
        )
      await user.click(screen.getByRole("button", { name: "Selected" }))
      await user.click(
        screen.getByRole("combobox", { name: "Accounting period" })
      )
      await user.click(await screen.findByRole("option", { name: /2026-09/ }))
      expect(
        screen.getByLabelText("Counted quantity for variant-q~")
      ).toHaveValue(edited)
      const approve = screen.getByRole("button", { name: "Apply count" })
      expect(approve).toBeDisabled()
      await user.click(approve)
      expect(approvals).toHaveLength(0)
    }
  )

  it("rejects a cleared saved count even when another row has an entered count", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const saved = detail({
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "8",
          variance_quantity: "-2",
        },
        { ...detail().lines[0], id: "variant-2~", variant_id: "variant-2" },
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
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await user.clear(
      await screen.findByLabelText("Counted quantity for variant-q~")
    )
    await user.type(
      screen.getByLabelText("Counted quantity for variant-2~"),
      "9"
    )
    await user.click(
      screen.getByRole("button", { name: "Save counts (stock unchanged)" })
    )
    expect(
      await screen.findByText(
        "Enter a count for every edited row before saving."
      )
    ).toBeInTheDocument()
    expect(puts).toHaveLength(0)
    expect(
      screen.getByLabelText("Counted quantity for variant-q~")
    ).toHaveValue("")
    expect(
      screen.getByLabelText("Counted quantity for variant-2~")
    ).toHaveValue("9")
    expect(screen.getByRole("button", { name: "Apply count" })).toBeDisabled()
    await user.type(
      screen.getByLabelText("Counted quantity for variant-q~"),
      "0"
    )
    await user.click(
      screen.getByRole("button", { name: "Save counts (stock unchanged)" })
    )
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
    await user.click(await screen.findByRole("button", { name: "Open" }))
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
    await user.click(screen.getByRole("button", { name: "Start new draft" }))
    await user.click(
      screen.getByRole("button", { name: "Start draft at current location" })
    )
    await waitFor(() => expect(screen.getByLabelText(/Note/)).toHaveValue(""))
    expect(screen.getByLabelText("Cost of each (optional)")).toHaveValue("")
    expect(screen.getByLabelText("Batch number (optional)")).toHaveValue("")
    expect(screen.getByRole("combobox", { name: "Reason" })).toHaveTextContent(
      "Stock count correction"
    )
    expect(
      screen.queryByLabelText(
        "Shortage of Counter product · Quantity stock quantity 1"
      )
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Apply count" }))
    expect(
      await screen.findByText(
        "Choose an open accounting period before applying."
      )
    ).toBeInTheDocument()
    expect(approvals).toHaveLength(0)
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("button", { name: "Apply count" }))
    await waitFor(() => expect(approvals).toHaveLength(1))
    const payload = JSON.parse(approvals[0] as string)
    expect(payload.reason_code).toBe("count_correction")
    expect(payload.surplus_costs).toBeUndefined()
    expect(payload.shortage_lots).toBeUndefined()
    expect(payload.note).toBeUndefined()
  })

  it.each(["typing", "paste"])(
    "sends the extra stock cost and batch facts for the named item on %s",
    async (mode) => {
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
          if (input.endsWith("/api/stocktakes/stocktake-1"))
            return json(counted)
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
      await user.click(await screen.findByRole("button", { name: "Open" }))
      const section = await screen.findByRole("region", {
        name: "Cost of extra stock",
      })
      expect(
        within(section).getByRole("group", {
          name: "Counter product · Quantity stock",
        })
      ).toBeInTheDocument()
      const cost = within(section).getByLabelText("Cost of each (optional)")
      if (mode === "typing") {
        await user.type(cost, "4.00")
      } else {
        await user.click(cost)
        await user.paste("4.00")
      }
      await user.type(
        within(section).getByLabelText("Batch number (optional)"),
        "LOT-REAL"
      )
      await user.type(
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
      await user.click(screen.getByRole("button", { name: "Apply count" }))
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
    }
  )

  it("asks for the cost before sending batch facts for extra stock", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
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
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await user.type(
      await screen.findByLabelText("Batch number (optional)"),
      "LOT-1"
    )
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("button", { name: "Apply count" }))
    expect(
      await screen.findByText(
        "Enter the cost of each extra Counter product · Quantity stock, or clear its batch number, expiry date and supplier."
      )
    ).toBeInTheDocument()
    expect(posts).toHaveLength(0)
  })

  it("asks for extra stock costs only for items counted above expected", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const counted = detail({
      lines: [
        {
          ...detail().lines[0],
          counted_quantity: "8",
          variance_quantity: "-2",
        },
      ],
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(counted)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    expect(
      await screen.findByRole("button", { name: "Apply count" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Cost of extra stock" })
    ).not.toBeInTheDocument()
  })

  it("never asks for a cost for an extra device", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const counted = detail({
      lines: [
        {
          ...detail().lines[0],
          id: "variant-phone~device-1",
          variant_id: "variant-phone",
          tracking_mode: "serialized",
          device_id: "device-1",
          device_status: "available",
          expected_quantity: "0.0000",
          counted_quantity: "1",
          variance_quantity: "1",
        },
      ],
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(counted)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    expect(
      await screen.findByRole("button", { name: "Apply count" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Cost of extra stock" })
    ).not.toBeInTheDocument()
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
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await screen.findByLabelText("Counted quantity for variant-q~")
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.clear(screen.getByLabelText("Counted quantity for variant-q~"))
    await user.type(
      screen.getByLabelText("Counted quantity for variant-q~"),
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
      screen.getByLabelText("Counted quantity for variant-q~")
    ).toHaveValue("10")
    await user.click(approve)
    await waitFor(() => expect(approvals).toHaveLength(1))
    expect(JSON.parse(approvals[0] as string).expected_version).toBe(2)
  })

  it("blocks cashiers without calling the API", async () => {
    authMock.user = { id: "u3", username: "till", role: "cashier" }
    const fetchMock = vi.fn(async () => json([]))
    vi.stubGlobal("fetch", fetchMock)
    renderWorkspace()
    expect(
      await screen.findByText(/Cashiers have no stock count/)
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
    expect(await screen.findByText(/Counter check/)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Open" }))
    expect(
      await screen.findByText("Draft at MAIN · Current location")
    ).toBeInTheDocument()
    expect(screen.getByText(/never changes stock/)).toBeInTheDocument()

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

  it("submits only entered counts and never synthesizes confirmation", async () => {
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
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await screen.findByText("Stock changed since the count started")

    // Touch only the first row; the untouched row must not be submitted.
    await user.type(
      screen.getByLabelText("Counted quantity for variant-q~"),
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
      screen.getByLabelText("Counted quantity for variant-q~"),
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

  it("refuses to save when no counts were entered", async () => {
    const puts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(detail())
        if (input.endsWith("/api/stocktakes/stocktake-1/counts")) {
          puts.push(init?.body)
          return json(detail())
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await screen.findByText("Draft at MAIN · Current location")
    await user.click(screen.getByRole("button", { name: /Save counts/ }))
    expect(
      await screen.findByText(/Enter at least one count/)
    ).toBeInTheDocument()
    expect(puts).toHaveLength(0)
  })

  it("blocks saving dirty edits after a remote version change", async () => {
    authMock.user = { id: "u1", username: "owner", role: "owner" }
    const puts: unknown[] = []
    let detailCalls = 0
    const v1 = detail({ version: 1 })
    const v2 = detail({
      version: 2,
      stale: true,
      recount_required: true,
      snapshot_at: "2026-09-20T11:00:00Z",
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (
          input.endsWith("/api/stocktakes/stocktake-1") &&
          (init?.method ?? "GET") === "GET"
        ) {
          detailCalls += 1
          return json(detailCalls === 1 ? v1 : v2)
        }
        if (input.endsWith("/api/stocktakes/stocktake-1/counts")) {
          puts.push(init?.body)
          return json(v2)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await screen.findByText("Draft at MAIN · Current location")

    await user.type(
      screen.getByLabelText("Counted quantity for variant-q~"),
      "9"
    )
    await user.click(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    )
    expect(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    ).toBeChecked()

    // A reconnect refetch picks up another operator's save: version 1 → 2.
    window.dispatchEvent(new Event("offline"))
    window.dispatchEvent(new Event("online"))
    expect(
      await screen.findByText("Draft updated while editing")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Apply count" })).toBeDisabled()
    // Pending confirmation is revoked by the version change.
    expect(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    ).not.toBeChecked()

    await user.click(screen.getByRole("button", { name: /Save counts/ }))
    expect(
      await screen.findByText(/changed while you were editing/)
    ).toBeInTheDocument()
    expect(puts).toHaveLength(0)
  })

  it("flags a stale snapshot and offers rebase", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/stocktakes"))
          return json([summary({ stale: true })])
        if (input.endsWith("/api/stocktakes/stocktake-1")) {
          return json(detail({ stale: true, recount_required: true }))
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect((await screen.findAllByText("Out of date"))[0]).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Open" }))
    expect(
      await screen.findByText("Stock changed since the count started")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Refresh count" })
    ).toBeInTheDocument()
  })

  it("cancels rebase without losing count entries or approval facts", async () => {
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
          variance_quantity: "1",
        },
      ],
    })
    const rebases: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/rebase")) rebases.push(input)
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(saved)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    const count = await screen.findByLabelText(
      "Counted quantity for variant-q~"
    )
    await user.clear(count)
    await user.type(count, "9.375")
    await user.type(
      screen.getByLabelText("Counted quantity for variant-other~"),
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
      screen.getByLabelText("Counted quantity for variant-other~")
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
  })

  it("confirms the captured version and keeps unsaved entries when rebase is rejected", async () => {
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
        if (input.endsWith("/api/stocktakes/stocktake-1"))
          return json(detail({ version: 7, stale: true }))
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    const count = await screen.findByLabelText(
      "Counted quantity for variant-q~"
    )
    await user.type(count, "9.375")
    await user.click(
      screen.getByRole("checkbox", {
        name: "I counted again after stock changed",
      })
    )
    await user.click(screen.getByRole("button", { name: "Refresh count" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(
      within(dialog).getByText(/Refreshing the count discards/)
    ).toBeInTheDocument()
    expect(rebases).toHaveLength(0)
    await user.click(
      within(dialog).getByRole("button", {
        name: "Discard unsaved counts and refresh",
      })
    )
    await waitFor(() => expect(rebases).toHaveLength(1))
    expect(rebases[0].url).toMatch(/\/stocktake-1\/rebase$/)
    expect(JSON.parse(rebases[0].body)).toEqual({ expected_version: 7 })
    expect(screen.getByRole("button", { name: "Refreshing" })).toBeDisabled()
    expect(count).toBeDisabled()
    expect(count).toHaveValue("9.375")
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
    await user.click(await screen.findByRole("button", { name: "Open" }))
    const count = await screen.findByLabelText(
      "Counted quantity for variant-q~"
    )
    await user.clear(count)
    await user.type(count, "9.375")
    await user.type(
      screen.getByLabelText("Counted quantity for variant-other~"),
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
    expect(
      screen.getByLabelText("Counted quantity for variant-q~")
    ).toHaveValue("8.0000")
    expect(
      screen.getByLabelText("Counted quantity for variant-other~")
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

  it("does not silently replace the confirmation version after a remote refresh", async () => {
    let current = detail({ stale: true })
    const rebases: string[] = []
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
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(current)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await user.type(
      await screen.findByLabelText("Counted quantity for variant-q~"),
      "9.375"
    )
    await user.click(screen.getByRole("button", { name: "Refresh count" }))
    const dialog = await screen.findByRole("alertdialog")
    current = detail({ version: 2, stale: true })
    window.dispatchEvent(new Event("offline"))
    window.dispatchEvent(new Event("online"))
    await waitFor(() =>
      expect(
        screen.getByLabelText("Counted quantity for variant-q~")
      ).toHaveAttribute("data-session-version", "2")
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
      screen.getByLabelText("Counted quantity for variant-q~")
    ).toHaveValue("9.375")
  })

  it("rebases directly when there are no unsaved count entries", async () => {
    const rebases: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/rebase")) {
          rebases.push(init?.body as string)
          return json(detail({ version: 2 }))
        }
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1"))
          return json(detail({ stale: true }))
        return json([])
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await user.click(
      await screen.findByRole("button", { name: "Refresh count" })
    )
    await waitFor(() => expect(rebases).toHaveLength(1))
    expect(JSON.parse(rebases[0])).toEqual({ expected_version: 1 })
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })
})
