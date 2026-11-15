import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { PartyActivity } from "./party-activity"

afterEach(() => vi.unstubAllGlobals())

function row(overrides: Record<string, unknown>) {
  return {
    id: "doc",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-1",
    party_id: "p1",
    party_name: "QA Customer",
    originating_document_id: null,
    total: "100.00",
    item_count: 1,
    posted_at: "2026-10-01T09:00:00Z",
    search_text: "",
    outstanding_amount: "0.00",
    due_on: null,
    payment_state: "paid",
    reversed: false,
    has_returns: false,
    ...overrides,
  }
}

describe("PartyActivity", () => {
  it("shows the live payment badge for sales only", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          rows: [
            row({
              id: "s1",
              doc_number: "SI-9",
              payment_state: "overdue",
              outstanding_amount: "40.00",
            }),
            row({
              id: "s2",
              doc_number: "SI-8",
              reversed: true,
              payment_state: "not_applicable",
            }),
            row({
              id: "p1",
              doc_type: "supplier_purchase",
              doc_number: "PB-1",
              outstanding_amount: null,
              payment_state: "not_applicable",
            }),
          ],
          has_more: false,
        })
      )
    )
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
    const partyRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => <PartyActivity partyId="p1" />,
    })
    const router = createRouter({
      routeTree: rootRoute.addChildren([partyRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    })
    render(<RouterProvider router={router} />)

    // Each document is a row of the shared table, opened from its Open.
    const rowOf = async (number: RegExp) => {
      const open = await screen.findByRole("button", { name: number })
      const row = open.closest<HTMLElement>('[role="row"]')
      expect(row).not.toBeNull()
      return row as HTMLElement
    }
    const overdue = await rowOf(/^Open .*SI-9/)
    expect(within(overdue).getByText("Overdue")).toBeInTheDocument()
    const reversed = await rowOf(/^Open .*SI-8/)
    expect(within(reversed).getByText(/Cancelled/)).toBeInTheDocument()
    expect(within(reversed).queryByText("Paid")).toBeNull()
    expect(within(reversed).queryByText("Unavailable")).toBeNull()
    const purchase = await rowOf(/^Open .*PB-1/)
    expect(within(purchase).queryByText("Unavailable")).toBeNull()
  })
})
