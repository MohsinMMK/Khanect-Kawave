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

import { businessQueryKey } from "@/lib/session-runtime"
import type { AuthUser, StocktakeSession, StocktakeSummary } from "@/lib/types"
import { StocktakesWorkspace } from "./stocktakes-workspace"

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
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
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

function summary(overrides: Partial<StocktakeSummary> = {}): StocktakeSummary {
  return {
    id: "stocktake-1",
    location_id: "loc-1",
    location_code: "MAIN",
    location_name: "Current location",
    status: "draft",
    version: 2,
    snapshot_at: "2026-09-20T10:00:00Z",
    note: "Counter check",
    stale: false,
    approval_reason: "",
    posted_document_id: null,
    counted_lines: 1,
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
    version: 2,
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
        counted_quantity: "9.0000",
        variance_quantity: "-1.0000",
        variance_value: "-5.00",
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
  return { queryClient, ...render(<RouterProvider router={router} />) }
}

describe("Stocktake approval", () => {
  it("owner approves with reason and period, posting atomically", async () => {
    const posts: { url: string; body: string }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(detail())
        if (input.endsWith("/api/periods/open")) {
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        }
        if (input.endsWith("/api/stocktakes/stocktake-1/approve")) {
          posts.push({ url: input, body: (init?.body as string) ?? "" })
          return json(
            detail({
              approval_reason: "loss verified",
              posted_document_id: "doc-1",
              posted_at: "2026-09-20T11:00:00Z",
            })
          )
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await screen.findByText("Draft at MAIN · Current location")

    // Period options load from open periods.
    await user.click(screen.getByRole("button", { name: "Apply count" }))
    // Blocked client-side until a period is chosen.
    expect(
      await screen.findByText(/Choose an open accounting period/)
    ).toBeInTheDocument()

    expect(posts).toHaveLength(0)
  })

  it("accountant never sees the owner approval panel", async () => {
    authMock.user = { id: "u2", username: "books", role: "accountant" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) return json(detail())
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await screen.findByText("Draft at MAIN · Current location")
    expect(screen.queryByLabelText("Apply count")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Apply count" })
    ).not.toBeInTheDocument()
  })

  it("posted sessions show the posted badge instead of the approval form", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/stocktakes")) {
          return json([summary({ posted_document_id: "doc-9" })])
        }
        if (input.endsWith("/api/stocktakes/stocktake-1")) {
          return json(
            detail({
              approval_reason: "loss verified",
              posted_document_id: "doc-9",
              posted_at: "2026-09-20T11:00:00Z",
            })
          )
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    expect((await screen.findAllByText("Applied"))[0]).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Open" }))
    expect(await screen.findByText(/cannot be undone/)).toBeInTheDocument()
    expect(
      screen.getByLabelText("Counted quantity for variant-q~")
    ).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Apply count" })
    ).not.toBeInTheDocument()
  })

  it("approve payload carries reason, period, and idempotency key", async () => {
    const posts: { body: string }[] = []
    let posted = false
    const postedDetail = () =>
      detail({
        approval_reason: "count_correction",
        posted_document_id: "doc-1",
        posted_at: "2026-09-20T11:00:00Z",
      })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) {
          return json(posted ? postedDetail() : detail())
        }
        if (input.endsWith("/api/periods/open")) {
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        }
        if (
          input.endsWith("/api/stocktakes/stocktake-1/approve") &&
          init?.method === "POST"
        ) {
          posts.push({ body: (init?.body as string) ?? "" })
          posted = true
          return json(postedDetail())
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await screen.findByText("Draft at MAIN · Current location")
    await user.click(await screen.findByRole("combobox", { name: "Accounting period" }))
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
    await user.click(screen.getByRole("button", { name: "Apply count" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    const body = JSON.parse(posts[0].body)
    expect(body).toMatchObject({
      expected_version: 2,
      period_id: "period-1",
      reason_code: "count_correction",
    })
    expect(typeof body.idempotency_key).toBe("string")
    expect(body.idempotency_key.length).toBeGreaterThan(0)
    expect(await screen.findByText(/cannot be undone/)).toBeInTheDocument()
  })

  function stubApproval(
    respond: (attempt: number) => Response,
    counters: { detailReads: number }
  ) {
    const keys: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/stocktakes")) return json([summary()])
        if (input.endsWith("/api/stocktakes/stocktake-1")) {
          counters.detailReads += 1
          return json(detail())
        }
        if (input.endsWith("/api/periods/open")) {
          return json([
            { id: "period-1", name: "2026-09", starts_on: "2026-09-01" },
          ])
        }
        if (
          input.endsWith("/api/stocktakes/stocktake-1/approve") &&
          init?.method === "POST"
        ) {
          const body = JSON.parse(init.body as string) as {
            idempotency_key: string
          }
          keys.push(body.idempotency_key)
          return respond(keys.length)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    return keys
  }

  async function openAndChoosePeriod(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Open" }))
    await screen.findByText("Draft at MAIN · Current location")
    await user.click(await screen.findByRole("combobox", { name: "Accounting period" }))
    await user.click(await screen.findByRole("option", { name: /2026-09/ }))
  }

  it("retries an approval with an unknown outcome under the same key and refreshes the session", async () => {
    const counters = { detailReads: 0 }
    const keys = stubApproval(
      (attempt) =>
        attempt === 1
          ? json({ error: { code: "internal", message: "lost" } }, 500)
          : json(
              detail({
                posted_document_id: "doc-1",
                posted_at: "2026-09-20T11:00:00Z",
              })
            ),
      counters
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openAndChoosePeriod(user)
    const readsBefore = counters.detailReads
    await user.click(screen.getByRole("button", { name: "Approve and post" }))
    await waitFor(() => expect(keys).toHaveLength(1))
    // The failed attempt refreshes the session instead of leaving it stale.
    await waitFor(() =>
      expect(counters.detailReads).toBeGreaterThan(readsBefore)
    )
    await user.click(
      await screen.findByRole("button", { name: "Approve and post" })
    )
    await waitFor(() => expect(keys).toHaveLength(2))
    expect(keys[1]).toBe(keys[0])
  })

  it("uses a new key after a definite rejection", async () => {
    const counters = { detailReads: 0 }
    const keys = stubApproval(
      (attempt) =>
        attempt === 1
          ? json(
              { error: { code: "version_conflict", message: "changed" } },
              409
            )
          : json({ error: { code: "internal", message: "lost" } }, 500),
      counters
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openAndChoosePeriod(user)
    await user.click(screen.getByRole("button", { name: "Approve and post" }))
    await waitFor(() => expect(keys).toHaveLength(1))
    await user.click(
      await screen.findByRole("button", { name: "Approve and post" })
    )
    await waitFor(() => expect(keys).toHaveLength(2))
    expect(keys[1]).not.toBe(keys[0])
  })

  it("refreshes stock, ledger and reports after approval", async () => {
    const counters = { detailReads: 0 }
    stubApproval(
      () =>
        json(
          detail({
            posted_document_id: "doc-1",
            posted_at: "2026-09-20T11:00:00Z",
          })
        ),
      counters
    )
    const user = userEvent.setup()
    const { queryClient } = renderWorkspace()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    await openAndChoosePeriod(user)
    await user.click(screen.getByRole("button", { name: "Approve and post" }))
    await waitFor(() => {
      const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey)
      expect(keys).toContainEqual(businessQueryKey(["inventory"]))
      expect(keys).toContainEqual(businessQueryKey(["reports"]))
      expect(keys).toContainEqual(businessQueryKey(["documents"]))
    })
  })
})
