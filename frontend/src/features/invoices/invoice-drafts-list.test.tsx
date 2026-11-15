import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { InvoiceDraftSummary } from "@/lib/invoice-drafts"
import { openToolbarSearch } from "@/test/toolbar-search"
import { InvoiceDraftsList } from "./invoice-drafts-list"

// The list keeps the Invoices title band (New sale, settings links).
vi.mock("@/features/sell/use-new-sale", () => ({
  useNewSale: () => ({ openSale: vi.fn(), warmSale: vi.fn() }),
}))
vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: { id: "u1", username: "cashier", role: "cashier" },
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
  vi.unstubAllGlobals()
  // Saved views live in this browser; each test starts from the defaults.
  window.localStorage.clear()
})

const mayaRow = "Open Maya Stores, PO-77"

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function summary(
  overrides: Partial<InvoiceDraftSummary> = {}
): InvoiceDraftSummary {
  return {
    id: "draft-1",
    status: "open",
    version: 3,
    party_id: "customer-1",
    party_name: "Maya Stores",
    customer_reference: "PO-77",
    line_count: 2,
    estimated_gross: "1015.00",
    created_by_user_id: "cashier-1",
    created_by_name: "Sara",
    created_at: "2026-10-08T07:00:00Z",
    updated_at: "2026-10-08T08:30:00Z",
    ...overrides,
  }
}

function renderList() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const listRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices",
    component: () => <InvoiceDraftsList />,
  })
  const draftRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices/drafts/$draftId",
    component: () => <p>Draft editor</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([listRoute, draftRoute]),
    history: createMemoryHistory({ initialEntries: ["/invoices"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("InvoiceDraftsList", () => {
  it("lists drafts with an incomplete gross and loads more by cursor", async () => {
    const urls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input)
        urls.push(url)
        if (url.includes("cursor=next-1"))
          return json({
            items: [
              summary({
                id: "draft-2",
                party_id: null,
                party_name: null,
                customer_reference: null,
                estimated_gross: null,
              }),
            ],
            next_cursor: null,
          })
        return json({ items: [summary()], next_cursor: "next-1" })
      })
    )
    const user = userEvent.setup()
    renderList()
    await screen.findByRole("button", { name: mayaRow })
    const table = screen.getByRole("treegrid")
    expect(within(table).getByText("PO-77")).toBeInTheDocument()
    expect(within(table).getByText("QAR 1,015.00")).toBeInTheDocument()
    expect(within(table).getByText("Sara")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Load more" }))
    expect(
      await screen.findByRole("button", { name: "Open Walk-in customer" })
    ).toBeInTheDocument()
    expect(within(table).getByText("Incomplete")).toBeInTheDocument()
    expect(urls[0]).toContain("/api/invoice-drafts/page?limit=50")
    expect(urls[1]).toContain("cursor=next-1")
  })

  it("searches drafts on the server", async () => {
    const urls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input)
        urls.push(url)
        return json({
          items: url.includes("search=") ? [] : [summary()],
          next_cursor: null,
        })
      })
    )
    const user = userEvent.setup()
    renderList()
    await screen.findByRole("button", { name: mayaRow })
    await user.type(await openToolbarSearch(user, "Search drafts"), "PO-9")
    expect(await screen.findByText("No matching drafts")).toBeInTheDocument()
    expect(urls.at(-1)).toContain("search=PO-9")
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(
      await screen.findByRole("button", { name: mayaRow })
    ).toBeInTheDocument()
  })

  it("opens a draft in the editor from its row", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ items: [summary()], next_cursor: null }))
    )
    const user = userEvent.setup()
    renderList()
    await user.click(await screen.findByRole("button", { name: mayaRow }))
    expect(await screen.findByText("Draft editor")).toBeInTheDocument()
  })

  it("discards a draft after confirmation with its expected version", async () => {
    let discarded = false
    const deletes: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input)
        if (init?.method === "DELETE") {
          deletes.push(url)
          discarded = true
          return new Response(null, { status: 204 })
        }
        return json({ items: discarded ? [] : [summary()], next_cursor: null })
      })
    )
    const user = userEvent.setup()
    renderList()
    // Discard acts on one ticked draft.
    await user.click(
      await screen.findByRole("checkbox", { name: "Select Maya Stores, PO-77" })
    )
    await user.click(screen.getByRole("button", { name: "Discard draft" }))
    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard this draft?",
    })
    expect(deletes).toHaveLength(0)
    await user.click(
      within(dialog).getByRole("button", { name: "Discard draft" })
    )
    await waitFor(() => expect(deletes).toHaveLength(1))
    expect(deletes[0]).toContain(
      "/api/invoice-drafts/draft-1?expected_version=3"
    )
    expect(await screen.findByText("No drafts")).toBeInTheDocument()
    expect(
      screen.getByText("Unfinished invoices save here automatically.")
    ).toBeInTheDocument()
  })
})
