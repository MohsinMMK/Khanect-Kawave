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
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser, DocumentView } from "@/lib/types"
import { DocumentPage } from "./document-page"

const OWNER = {
  id: "owner-1",
  username: "owner",
  role: "owner",
  capabilities: [],
} as unknown as AuthUser

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({ user: OWNER }),
}))
vi.mock("@/features/sell/use-new-sale", () => ({
  useNewSale: () => ({ openSale: vi.fn(), warmSale: vi.fn() }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

/** A customer invoice, whose fallback style without shop defaults is detailed. */
const invoice: DocumentView = {
  id: "sale-1",
  doc_type: "sale",
  status: "posted",
  doc_number: "SI-1",
  period_id: "period-1",
  party_id: "customer-1",
  originating_document_id: null,
  linked_document_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: "2026-10-08T08:00:00Z",
  journal_id: null,
  tax_status: "not_configured",
  tax_applied: false,
  lines: [],
  journal_lines: [],
  settlements: [],
  original_on_account: "0.00",
}

function renderInvoicePage(settings: Promise<Response>) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (url.endsWith("/api/documents/sale-1")) return json(invoice)
      if (url.endsWith("/api/settings")) return settings
      if (url.includes("/fulfillments"))
        return json({
          sale_document_id: "sale-1",
          sale_status: "posted",
          delivery_enabled: false,
          immediate_services_enabled: false,
          records: [],
          eligible_lines: [],
        })
      if (url.includes("/balances"))
        return json({
          business_id: "b",
          document_id: "sale-1",
          balances: [],
          allocation_detail_availability: "available",
        })
      if (url.includes("/credit-notes"))
        return json({ rows: [], next_before_id: null })
      return json([])
    })
  )
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const appRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "/_app",
    component: () => <Outlet />,
  })
  const documentRoute = createRoute({
    getParentRoute: () => appRoute,
    path: "documents/$documentId",
    component: DocumentPage,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([appRoute.addChildren([documentRoute])]),
    history: createMemoryHistory({ initialEntries: ["/documents/sale-1"] }),
  })
  render(<RouterProvider router={router} />)
}

describe("DocumentPage invoice Print / PDF", () => {
  it("waits for settings and opens on the shop default when they answer late", async () => {
    let answerSettings: (response: Response) => void = () => {}
    renderInvoicePage(
      new Promise<Response>((resolve) => {
        answerSettings = resolve
      })
    )
    await screen.findByRole("heading", { level: 1, name: "SI-1" })
    // Before settings answer there is no choice to make yet.
    expect(
      screen.queryByRole("button", { name: "Print / PDF" })
    ).not.toBeInTheDocument()

    answerSettings(
      json({
        shop_name: "Shop",
        document_template_default: "simple",
        document_paper_default: "a5",
      })
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Print / PDF" }))
    const dialog = await screen.findByRole("dialog", { name: "Print / PDF" })
    expect(within(dialog).getByLabelText("Document style")).toHaveTextContent(
      "Simple receipt"
    )
    expect(within(dialog).getByLabelText("Paper size")).toHaveTextContent(
      "A5 · 148 × 210 mm"
    )
  })
})
