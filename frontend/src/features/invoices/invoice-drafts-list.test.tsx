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
import { InvoiceDraftsList } from "./invoice-drafts-list"

afterEach(() => vi.unstubAllGlobals())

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
  it("lists drafts with links, an incomplete gross and cursor paging", async () => {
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
    const link = await screen.findByRole("link", { name: "Maya Stores" })
    expect(link).toHaveAttribute("href", "/invoices/drafts/draft-1")
    const table = screen.getByRole("table")
    expect(within(table).getByText("PO-77")).toBeInTheDocument()
    expect(within(table).getByText("QAR 1,015.00")).toBeInTheDocument()
    expect(within(table).getByText("Sara")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Next page" }))
    expect(
      await screen.findByRole("link", { name: "Walk-in customer" })
    ).toHaveAttribute("href", "/invoices/drafts/draft-2")
    expect(screen.getByText("Incomplete")).toBeInTheDocument()
    // Without a measurable page the pager falls back to 25 rows.
    expect(urls[0]).toContain("/api/invoice-drafts/page?limit=25")
    expect(urls[1]).toContain("cursor=next-1")
    expect(screen.getByRole("button", { name: "Next page" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    await user.click(screen.getByRole("button", { name: "Previous page" }))
    expect(
      await screen.findByRole("link", { name: "Maya Stores" })
    ).toBeInTheDocument()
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
    await screen.findByRole("link", { name: "Maya Stores" })
    await user.type(
      screen.getByRole("textbox", { name: "Search drafts" }),
      "PO-9"
    )
    expect(await screen.findByText("No matching drafts")).toBeInTheDocument()
    expect(urls.at(-1)).toContain("search=PO-9")
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(
      await screen.findByRole("link", { name: "Maya Stores" })
    ).toBeInTheDocument()
  })

  it("opens a draft in the editor from its row", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ items: [summary()], next_cursor: null }))
    )
    const user = userEvent.setup()
    renderList()
    await screen.findByRole("link", { name: "Maya Stores" })
    expect(screen.getByText("1–1")).toBeInTheDocument()
    await user.click(screen.getByText("PO-77"))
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
    await user.click(
      await screen.findByRole("button", {
        name: "Discard draft for Maya Stores",
      })
    )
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
