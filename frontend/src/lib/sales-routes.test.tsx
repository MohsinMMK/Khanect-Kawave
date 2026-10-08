import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRouter } from "@tanstack/react-router"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import { WorkspaceRouter } from "@/components/workspace-router"
import { AuthProvider } from "@/lib/auth"
import { AppDirectionProvider } from "@/lib/direction-context"
import { sessionRuntime } from "@/lib/session-runtime"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import type { AuthUser } from "@/lib/types"
import { routeTree } from "@/routeTree.gen"
import { Route as InvoicesRoute } from "@/routes/_app/invoices/index"
import { Route as QuotesRoute } from "@/routes/_app/quotes/index"
import { Route as CustomerQuoteRoute } from "@/routes/quotes.$businessId.$quoteId"
import { Route as PublicInvoiceRoute } from "@/routes/i.$businessId.$invoiceId"

const staff: AuthUser = { id: "staff-1", username: "till", role: "cashier" }
const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status })

const originalComponents = {
  invoices: InvoicesRoute.options.component,
  quotes: QuotesRoute.options.component,
  customerQuote: CustomerQuoteRoute.options.component,
  publicInvoice: PublicInvoiceRoute.options.component,
}
const clients: QueryClient[] = []

afterEach(async () => {
  cleanup()
  for (const client of clients.splice(0)) {
    await client.cancelQueries()
    client.clear()
  }
  InvoicesRoute.update({ component: originalComponents.invoices })
  QuotesRoute.update({ component: originalComponents.quotes })
  CustomerQuoteRoute.update({ component: originalComponents.customerQuote })
  PublicInvoiceRoute.update({ component: originalComponents.publicInvoice })
  sessionRuntime.adopt(null, true)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderApp(path: string, signedIn: boolean) {
  sessionRuntime.adopt(signedIn ? staff : null, true)
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path === "/api/auth/me") return signedIn ? json(staff) : json({}, 401)
      if (path === "/api/settings") return json({})
      return json([])
    })
  )
  vi.stubGlobal("scrollTo", vi.fn())
  InvoicesRoute.update({
    component: function InvoicesFixture() {
      return <h1>Invoices fixture</h1>
    },
  })
  QuotesRoute.update({
    component: function QuotesFixture() {
      return <h1>Quotes fixture</h1>
    },
  })
  CustomerQuoteRoute.update({
    component: function CustomerQuoteFixture() {
      const { businessId, quoteId } = CustomerQuoteRoute.useParams()
      return (
        <h1>
          Customer quote {businessId}/{quoteId}
        </h1>
      )
    },
  })
  PublicInvoiceRoute.update({
    component: function PublicInvoiceFixture() {
      const { businessId, invoiceId } = PublicInvoiceRoute.useParams()
      return (
        <h1>
          Public invoice {businessId}/{invoiceId}
        </h1>
      )
    },
  })
  const authClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(authClient)
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultPendingMs: 0,
    defaultPendingMinMs: 0,
    context: {
      queryClient: authClient,
      authQueryClient: authClient,
      authUser: null,
    },
  })
  render(
    <QueryClientProvider client={authClient}>
      <ThemeProvider>
        <AppDirectionProvider>
          <AuthProvider>
            <SessionWorkspaceBoundary>
              {(client) => (
                <WorkspaceRouter
                  client={client}
                  authClient={authClient}
                  router={router}
                />
              )}
            </SessionWorkspaceBoundary>
          </AuthProvider>
        </AppDirectionProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
  return router
}

describe("Sales routes", () => {
  it("redirects a saved Sales & returns return link to the invoice return", async () => {
    const router = renderApp("/sales?original=sale-1", true)
    expect(
      await screen.findByRole("heading", { name: "Invoices fixture" })
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/invoices")
    expect(router.state.location.search).toEqual({ returnFor: "sale-1" })
  })

  it("redirects plain Sales & returns to Invoices without search", async () => {
    const router = renderApp("/sales", true)
    expect(
      await screen.findByRole("heading", { name: "Invoices fixture" })
    ).toBeInTheDocument()
    expect(router.state.location.search).toEqual({})
  })

  it("redirects Sales planning to Quotes", async () => {
    const router = renderApp("/sales-planning", true)
    expect(
      await screen.findByRole("heading", { name: "Quotes fixture" })
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/quotes")
  })

  it("keeps the customer quotation link public while signed out", async () => {
    const router = renderApp("/quotes/business-1/quote-1", false)
    expect(
      await screen.findByRole("heading", {
        name: "Customer quote business-1/quote-1",
      })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/business-1/quote-1")
    )
    expect(screen.queryByRole("button", { name: "Sales" })).toBeNull()
  })

  it("keeps the public invoice link public while signed out", async () => {
    const router = renderApp("/i/business-1/invoice-1", false)
    expect(
      await screen.findByRole("heading", {
        name: "Public invoice business-1/invoice-1",
      })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/i/business-1/invoice-1")
    )
    expect(screen.queryByRole("button", { name: "Sales" })).toBeNull()
  })

  it("does not treat a staff invoice draft address as a public link", async () => {
    const router = renderApp("/invoices/drafts/draft-1", false)
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"))
    expect(screen.queryByRole("heading", { name: /Public invoice/ })).toBeNull()
  })
})
