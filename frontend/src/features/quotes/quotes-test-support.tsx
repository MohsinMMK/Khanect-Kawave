import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router"
import { render } from "@testing-library/react"

import { NewSaleContext } from "@/features/sell/use-new-sale"
import type { SalesWorkItem, SalesWorkSummary, Variant } from "@/lib/types"
import { QuoteEditorPage } from "./quote-editor-page"
import {
  validateNewQuoteSearch,
  validateQuoteWorkSearch,
  validateQuotesSearch,
  type NewQuoteSearch,
  type QuoteWorkSearch,
  type QuotesSearch,
} from "./quote-search"
import { QuoteWorkPage } from "./quote-work-page"
import { QuotesPage } from "./quotes-page"

export function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

export function page(items: unknown[], nextCursor: string | null = null) {
  return json({ items, next_cursor: nextCursor, has_more: nextCursor !== null })
}

export function deferredResponse() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

export function urlOf(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString()
}

export function bodyOf(init?: RequestInit): unknown {
  return typeof init?.body === "string" ? JSON.parse(init.body) : null
}

export function plannedSale(): SalesWorkItem {
  return {
    id: "work-1",
    work_number: "QT-000001",
    kind: "quotation",
    status: "issued",
    version: 2,
    party_id: "customer-1",
    party_name: "Maya Stores",
    memo: "September quote",
    warranty_policy_id: null,
    total: "24.00",
    non_reserving: true,
    has_price_changes: true,
    has_availability_changes: false,
    revalidation_token: "token-current",
    refresh_revalidation_token: "token-refresh",
    created_at: "2026-09-20T10:00:00Z",
    updated_at: "2026-09-20T10:05:00Z",
    issued_at: "2026-09-20T10:05:00Z",
    accepted_at: null,
    cancelled_at: null,
    fulfillments: [],
    lines: [
      {
        id: "line-1",
        line_no: 1,
        kind: "accessory",
        device_id: null,
        variant_id: "variant-1",
        service_id: null,
        product_name: "Cable",
        item_name: "USB-C Cable",
        sku: "CABLE-1",
        base_unit_symbol: "pc",
        quantity: "2.0000",
        unit_price: "10.00",
        line_amount: "20.00",
        fulfilled_quantity: "0.0000",
        remaining_quantity: "2.0000",
        current_unit_price: "12.00",
        price_changed: true,
        available: true,
        availability_reason: null,
      },
    ],
  }
}

export function summaryOf(item: SalesWorkItem): SalesWorkSummary {
  return {
    id: item.id,
    work_number: item.work_number,
    kind: item.kind,
    status: item.status,
    version: item.version,
    party_id: item.party_id,
    party_name: item.party_name,
    total: item.total,
    line_count: item.lines.length,
    created_at: item.created_at,
    updated_at: item.updated_at,
    expires_at: null,
  }
}

export function cableVariant(overrides: Partial<Variant> = {}): Variant {
  return {
    id: "variant-1",
    product_id: "product-1",
    trim_id: null,
    trim_name: null,
    sku: "CABLE-1",
    barcode: null,
    name: "USB-C Cable",
    tracking_mode: "quantity",
    condition_default: "new",
    required_identifier_kind: null,
    base_unit_id: "unit-each",
    base_selling_price: "15.00",
    is_active: true,
    ...overrides,
  }
}

const NEW_SALE_STUB = {
  openSale: () => undefined,
  sellTo: () => undefined,
  warmSale: () => undefined,
}

/** Renders the Quotes routes (list, new, record) over a memory history. */
export function renderQuotes(path = "/quotes") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        {/* More on the register offers New sale; the till is not under test. */}
        <NewSaleContext.Provider value={NEW_SALE_STUB}>
          <Outlet />
        </NewSaleContext.Provider>
      </QueryClientProvider>
    ),
  })
  const listRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/quotes",
    validateSearch: validateQuotesSearch,
    component: function QuotesFixture() {
      const search = listRoute.useSearch()
      const navigate = useNavigate()
      return (
        <QuotesPage
          search={search}
          onSearchChange={(patch) =>
            void navigate({
              to: "/quotes",
              // The app router's search union also carries other routes'
              // `view` values; this fixture only routes /quotes.
              search: (previous) => ({
                ...(previous as QuotesSearch),
                ...patch,
              }),
              replace: true,
            })
          }
        />
      )
    },
  })
  const newRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/quotes/new",
    validateSearch: validateNewQuoteSearch,
    component: function NewQuoteFixture() {
      const search = newRoute.useSearch() as NewQuoteSearch
      return (
        <QuoteEditorPage
          work={null}
          initialKind={search.type ?? "quotation"}
          initialCustomerId={search.customer ?? null}
        />
      )
    },
  })
  const workRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/quotes/$workId",
    validateSearch: validateQuoteWorkSearch,
    component: function QuoteFixture() {
      const { workId } = workRoute.useParams()
      const search = workRoute.useSearch() as QuoteWorkSearch
      return (
        <QuoteWorkPage
          key={workId}
          workId={workId}
          done={search.done}
          onClearDone={() =>
            void router.navigate({
              to: "/quotes/$workId",
              params: { workId },
              search: {},
              replace: true,
            })
          }
        />
      )
    },
  })
  const documentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/documents/$documentId",
    component: () => <p>Invoice page</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      listRoute,
      newRoute,
      workRoute,
      documentRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  return {
    ...render(<RouterProvider router={router} />),
    router,
    queryClient,
  }
}
