import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { LiveBalances } from "./live-balances"
afterEach(() => vi.unstubAllGlobals())
function show(customerSide = true) {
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
  const balanceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => (
      <LiveBalances
        documentId="invoice"
        partyId="party"
        customerSide={customerSide}
      />
    ),
  })
  const moneyRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/money",
    component: () => <p>Payment workspace</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([balanceRoute, moneyRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  return { ...render(<RouterProvider router={router} />), router }
}
describe("live residual balance", () => {
  it("shows exact original, allocated and remaining amounts separately without inferring paid status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              business_id: "business",
              document_id: "invoice",
              allocation_detail_availability: "partial_for_role",
              balances: [
                {
                  entry_id: "receivable",
                  entry_kind: "receivable",
                  original_amount: "100.00",
                  allocated_amount: "25.00",
                  open_amount: "75.00",
                  allocations: [],
                },
              ],
            }),
            { status: 200 }
          )
      )
    )
    const view = show()
    expect(await screen.findByText("Remaining")).toBeInTheDocument()
    const remaining = screen.getByText("Remaining").closest("div")!
    expect(within(remaining).getByText("QAR 75.00")).toBeInTheDocument()
    expect(view.container).toHaveTextContent("QAR 100.00")
    expect(view.container).toHaveTextContent("QAR 25.00")
    expect(view.container).not.toHaveTextContent("Paid")
    expect(
      screen.getByText(
        "Some allocation details are unavailable for your access."
      )
    ).toBeInTheDocument()
    const paymentLink = screen.getByRole("link", {
      name: "Record customer payment",
    })
    expect(paymentLink).toHaveAttribute(
      "href",
      "/money?task=customer-payment&party=party"
    )
    expect(
      screen.queryByRole("button", { name: "Record customer payment" })
    ).not.toBeInTheDocument()
    paymentLink.focus()
    await userEvent.keyboard("{Enter}")
    expect(await screen.findByText("Payment workspace")).toBeInTheDocument()
    expect(view.router.state.location.search).toEqual({
      task: "customer-payment",
      party: "party",
    })
  })
  it("keeps supplier payment actions separate even when the same party has both roles", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              business_id: "business",
              document_id: "invoice",
              balances: [],
              allocation_detail_availability: "available",
            }),
            { status: 200 }
          )
      )
    )
    show(false)
    expect(
      await screen.findByText(
        "No ledger balance entries are recorded for this document."
      )
    ).toBeInTheDocument()
    expect(screen.getByText("Current supplier balance")).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Record supplier payment" })
    ).toHaveAttribute("href", "/money?task=supplier-payment&party=party")
    expect(
      screen.queryByText("Record customer payment")
    ).not.toBeInTheDocument()
  })
})
