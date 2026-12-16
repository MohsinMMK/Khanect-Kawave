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
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { hasRetainedPosting } from "@/components/command-palette/retained-posting-guard"
import type { DocumentSummary } from "@/lib/types"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { InvoicesPage } from "./invoices-page"
import { validateInvoicesSearch, type InvoicesSearch } from "./invoice-search"
import { registerBusinessDay } from "./invoice-register"
import { emptyCustomPropertiesResponse } from "@/test/custom-property-fixtures"

const saleAction = vi.hoisted(() => ({ open: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: toasts }))
vi.mock("@/features/sell/use-new-sale", () => ({
  useNewSale: () => ({ openSale: saleAction.open, warmSale: vi.fn() }),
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
  saleAction.open.mockReset()
  toasts.success.mockReset()
  toasts.error.mockReset()
  window.localStorage.clear()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function summary(
  overrides: Partial<DocumentSummary> & Pick<DocumentSummary, "id">
): DocumentSummary {
  return {
    doc_type: "sale",
    status: "posted",
    doc_number: overrides.id.toUpperCase(),
    party_id: "cust1",
    party_name: "QA Customer",
    party_name_provenance: "recorded_at_issue",
    originating_document_id: null,
    total: "100.00",
    item_count: 1,
    posted_at: "2026-10-01T09:00:00Z",
    transaction_date: "2026-10-01",
    transaction_date_source: "recorded",
    transaction_sequence: 1,
    search_text: "",
    outstanding_amount: "0.00",
    due_on: null,
    payment_state: "paid",
    reversed: false,
    has_returns: false,
    ...overrides,
  }
}

const unpaid = summary({
  id: "si-4",
  doc_number: "SI-4",
  posted_at: "2026-10-04T09:00:00Z",
  transaction_date: "2026-10-04",
  total: "150.00",
  outstanding_amount: "150.00",
  due_on: "2099-10-18",
  payment_state: "unpaid",
})
const overdue = summary({
  id: "si-3",
  doc_number: "SI-3",
  posted_at: "2026-10-03T09:00:00Z",
  transaction_date: "2026-10-03",
  total: "80.00",
  outstanding_amount: "30.00",
  due_on: "2026-10-05",
  payment_state: "overdue",
  has_returns: true,
})
const paid = summary({
  id: "si-2",
  doc_number: "SI-2",
  posted_at: "2026-10-02T09:00:00Z",
  transaction_date: "2026-10-02",
  party_id: null,
  party_name: null,
  party_name_provenance: "not_applicable",
})
const reversed = summary({
  id: "si-1",
  doc_number: "SI-1",
  status: "posted",
  reversed: true,
  payment_state: "not_applicable",
  outstanding_amount: "0.00",
})
const saleReturn = summary({
  id: "sr-1",
  doc_type: "sale_return",
  doc_number: "SR-1",
  originating_document_id: "si-3",
  outstanding_amount: null,
  payment_state: "not_applicable",
  total: "20.00",
})

type PageRequest = {
  scope: string
  search: string
  date_from: string | null
  payment_state: string | null
  sort: string | null
  offset: number
  limit: number
}

const SALES_SUMMARY = {
  business_date: "2026-10-08",
  currency: "QAR",
  date_from: null,
  date_to: null,
  open: { count: 1, amount: "150.00" },
  overdue: { count: 1, amount: "30.00" },
  paid: { count: 1, amount: "100.00" },
}

const CUSTOMERS = [
  {
    id: "cust1",
    display_name: "Maya Stores",
    is_customer: true,
    is_supplier: false,
    is_active: true,
  },
]

const weekly = (amounts: string[]) =>
  amounts.map((amount, index) => ({
    period_end: `2026-10-0${index + 1}`,
    amount,
    count: 1,
  }))

const SALES_KPIS = {
  business_date: "2026-12-12",
  currency: "QAR",
  owed: { count: 12, amount: "24600.00", series: weekly(["1", "2", "3"]) },
  overdue: { count: 5, amount: "12150.00", series: weekly(["3", "2"]) },
  due_next_30: { count: 3, amount: "12450.00", series: [] },
  collected_month: {
    amount: "86450.00",
    prev_amount: "71446.00",
    change_pct: "21.0",
    series: weekly(["1", "4"]),
  },
}

const REGISTER_COUNTS = {
  all: 238,
  drafts: 4,
  sent: 21,
  overdue: 5,
  paid: 208,
  upcoming: 3,
}

/**
 * Server payment filter rules: a comma list of states; open is unpaid or
 * partly paid, never overdue.
 */
function matchesServerPayment(row: DocumentSummary, filter: string | null) {
  if (!filter) return true
  return filter
    .split(",")
    .some((state) =>
      state === "open"
        ? row.payment_state === "unpaid" ||
          row.payment_state === "partially_paid"
        : row.payment_state === state
    )
}

function stubRegister({
  sales = [unpaid, overdue, paid, reversed],
  returns = [saleReturn],
  salesSummary = () => json(SALES_SUMMARY),
  holdPage,
  summary = false,
  totalsCount = 238,
  sources,
  unclearPayments = 0,
}: {
  sales?: DocumentSummary[]
  returns?: DocumentSummary[]
  salesSummary?: (url: URL) => Response | Promise<Response>
  /** Delays a page answer until the returned promise settles. */
  holdPage?: (sort: string | null) => Promise<void> | undefined
  /** The server has the figures, counts and totals (else they are 404). */
  summary?: boolean
  /** How many invoices the totals line counts. */
  totalsCount?: number
  /** The customer's invoice sources; without them the server answers 404. */
  sources?: unknown
  /** How many payments get no clear answer before one is saved. */
  unclearPayments?: number
} = {}) {
  const pageRequests: PageRequest[] = []
  const summaryRequests: URL[] = []
  const receipts: unknown[] = []
  const totalsRequests: URLSearchParams[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      const properties = emptyCustomPropertiesResponse(url)
      if (properties) return properties
      if (url.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-10-08"))
      if (url.endsWith("/api/periods/open"))
        return json([
          {
            id: "per1",
            name: "Open period",
            starts_on: "2000-01-01",
            ends_on: "2999-12-31",
          },
        ])
      if (url.endsWith("/api/receipts") && init?.method === "POST") {
        receipts.push(JSON.parse(init.body as string))
        if (receipts.length <= unclearPayments)
          return json({ error: { code: "internal", message: "Failed" } }, 500)
        return json({ id: "rc-1", doc_type: "receipt" }, 201)
      }
      if (url.startsWith("/api/documents/sales-summary")) {
        const parsed = new URL(url, "http://localhost")
        summaryRequests.push(parsed)
        return salesSummary(parsed)
      }
      const missing = () =>
        json({ error: { code: "not_found", message: "Not found" } }, 404)
      if (url.startsWith("/api/documents/sales-kpis"))
        return summary ? json(SALES_KPIS) : missing()
      if (url.startsWith("/api/documents/register-counts"))
        return summary ? json(REGISTER_COUNTS) : missing()
      if (url.startsWith("/api/documents/page/totals")) {
        totalsRequests.push(new URL(url, "http://localhost").searchParams)
        return summary
          ? json({
              count: totalsCount,
              total: "412880.00",
              balance: "24600.00",
            })
          : missing()
      }
      if (url.includes("/api/documents/page?")) {
        const params = new URL(url, "http://localhost").searchParams
        const scope = params.get("scope") ?? "sale"
        const search = (params.get("search") ?? "").toLowerCase()
        const offset = Number(params.get("offset") ?? 0)
        const limit = Number(params.get("limit") ?? 50)
        const paymentState = params.get("payment_state")
        pageRequests.push({
          scope,
          search,
          date_from: params.get("date_from"),
          payment_state: paymentState,
          sort: params.get("sort"),
          offset,
          limit,
        })
        await holdPage?.(params.get("sort"))
        const rows = (scope === "sale_return" ? returns : sales).filter(
          (row) =>
            `${row.doc_number} ${row.party_name ?? "walk-in customer"}`
              .toLowerCase()
              .includes(search) && matchesServerPayment(row, paymentState)
        )
        return json({
          rows: rows.slice(offset, offset + limit),
          has_more: rows.length > offset + limit,
          business_date: "2026-10-08",
        })
      }
      if (url.includes("/api/documents?doc_type=sale_return")) return json([])
      if (url.includes("/api/documents?doc_type=sale")) return json([])
      if (url.endsWith("/returns")) return json([])
      if (url.endsWith("/balances"))
        return json({
          balances: [],
          allocation_detail_availability: "available",
        })
      if (url.endsWith("/api/parties")) return json(CUSTOMERS)
      if (url.endsWith("/api/sales-work/quote-9"))
        return json({ error: { code: "internal", message: "Failed" } }, 500)
      if (url.endsWith("/invoice-sources"))
        return sources ? json(sources) : missing()
      if (url.includes("/api/invoice-drafts/page"))
        return json({
          items: [
            {
              id: "draft-1",
              status: "open",
              version: 3,
              party_id: "cust1",
              party_name: "Maya Stores",
              customer_reference: "PO-77",
              line_count: 2,
              estimated_gross: "1015.00",
              created_by_user_id: "u1",
              created_by_name: "Sara",
              created_at: "2026-10-08T07:00:00Z",
              updated_at: "2026-10-08T08:30:00Z",
            },
          ],
          next_cursor: null,
        })
      const documentMatch = url.match(/\/api\/documents\/([^/?]+)$/)
      if (documentMatch) {
        const row = sales.find((item) => item.id === documentMatch[1])
        return json({
          ...row,
          period_id: "per1",
          linked_document_id: null,
          currency: "QAR",
          memo: "",
          offset_amount: null,
          journal_id: "j1",
          tax_status: "not_configured",
          tax_applied: false,
          original_on_account: row?.total ?? "0.00",
          lines: [],
          journal_lines: [],
          settlements: [],
        })
      }
      return json([])
    })
  )
  return { pageRequests, summaryRequests, receipts, totalsRequests }
}

/**
 * A saved view by name: with the status tabs on, the views are in View
 * settings.
 */
async function openSavedView(
  user: ReturnType<typeof userEvent.setup>,
  name: string
) {
  await user.click(screen.getByRole("button", { name: /^View settings/ }))
  await user.click(await screen.findByRole("menuitemradio", { name }))
}

function renderInvoices(path = "/invoices") {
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
  const invoicesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices",
    validateSearch: validateInvoicesSearch,
    component: function InvoicesFixture() {
      const search: InvoicesSearch = invoicesRoute.useSearch()
      const navigate = useNavigate()
      return (
        <InvoicesPage
          search={search}
          onSearchChange={(patch) =>
            void navigate({
              to: "/invoices",
              // Unscoped navigate types `previous` as the app-wide search
              // union, so narrow to this register's shape before merging.
              search: (previous: Record<string, unknown>) => ({
                ...(previous as InvoicesSearch),
                ...patch,
              }),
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
    component: () => <p>Document page</p>,
  })
  const draftRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices/drafts/$draftId",
    component: () => <p>Draft editor</p>,
  })
  const partyRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/customers",
    component: () => <p>Party page</p>,
  })
  const customerRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/customers/$customerId",
    component: () => <p>Customer page</p>,
  })
  const newInvoiceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices/new",
    validateSearch: (search: Record<string, unknown>) => search,
    component: () => <p>Invoice editor</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      invoicesRoute,
      documentRoute,
      draftRoute,
      partyRoute,
      customerRoute,
      newInvoiceRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  return { ...render(<RouterProvider router={router} />), router }
}

/** Each row's title cell has an Open button named by its number and customer. */
function openButton(label: string) {
  return screen.getByRole("button", { name: `Open ${label}` })
}

function rowFor(label: string) {
  const row = openButton(label).closest('[role="row"]')
  if (!row) throw new Error(`No row for ${label}`)
  return within(row as HTMLElement)
}

/** The invoice rows the open table shows. */
function shownInvoiceRows() {
  return screen.queryAllByRole("button", { name: /^Open SI-/ })
}

/** A board card's ⋯ menu moves it to another payment lane. */
async function moveCard(
  user: ReturnType<typeof userEvent.setup>,
  lane: HTMLElement,
  number: string,
  to: string
) {
  const card = (
    await within(lane).findByRole("button", { name: `Open ${number}` })
  ).closest("article") as HTMLElement
  await user.click(
    within(card).getByRole("button", { name: "Move to another payment" })
  )
  await user.click(await screen.findByRole("menuitem", { name: to }))
}

describe("invoice register helpers", () => {
  it("reads the business date and keeps defaults and unknown values out of the URL", () => {
    expect(
      registerBusinessDay({
        transaction_date: "2026-09-30",
        posted_at: "2026-10-01T10:00:00Z",
      })
    ).toBe("2026-09-30")
    expect(
      registerBusinessDay({
        transaction_date: null,
        posted_at: "2026-09-30T22:30:00Z",
      })
    ).toBe("2026-10-01")
    expect(
      registerBusinessDay({ transaction_date: null, posted_at: null })
    ).toBeNull()
    expect(validateInvoicesSearch({})).toEqual({})
    expect(
      validateInvoicesSearch({
        view: "table",
        tab: "archive",
        payment: "late",
        date: "yesterday",
        sort: "date_desc",
        q: " ",
      })
    ).toEqual({})
    expect(validateInvoicesSearch({ sort: "colour_asc" })).toEqual({})
    // `tab` is the earlier name of the Drafts and Returns views.
    expect(validateInvoicesSearch({ tab: "drafts" })).toEqual({
      view: "drafts",
    })
    expect(
      validateInvoicesSearch({
        view: "board",
        payment: "paid, late,open",
        date: "today",
        sort: "due_asc",
        q: "SI",
        invoice: "si-1",
        returnFor: "si-1",
      })
    ).toEqual({
      view: "board",
      payment: "open,paid",
      date: "today",
      sort: "due_asc",
      q: "SI",
      invoice: "si-1",
      returnFor: "si-1",
    })
  })
})

describe("InvoicesPage", () => {
  it("shows document and payment chips, due dates and live outstanding amounts", async () => {
    stubRegister()
    renderInvoices()
    expect(
      await screen.findByRole("heading", { name: "Invoices" })
    ).toBeInTheDocument()
    await screen.findByRole("button", { name: "Open SI-4, QA Customer" })
    const table = screen.getByRole("treegrid", { name: "All invoices" })
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent)
    ).toEqual([
      "Invoice",
      "Customer",
      "Date",
      "Due",
      "Status",
      "Payment",
      "Still owed",
      "Total",
    ])
    // The status tabs stand where the view tabs were; All is open.
    expect(
      within(screen.getByRole("tablist", { name: "Invoice status" })).getByRole(
        "tab",
        { name: "All" }
      )
    ).toHaveAttribute("aria-selected", "true")

    const unpaidRow = rowFor("SI-4, QA Customer")
    expect(unpaidRow.getByText("Unpaid")).toBeInTheDocument()
    expect(unpaidRow.getByText("Saved")).toBeInTheDocument()
    expect(unpaidRow.getByText("18 Oct 2099")).toBeInTheDocument()
    expect(unpaidRow.getAllByText("QAR 150.00")).toHaveLength(2)

    const overdueRow = rowFor("SI-3, QA Customer")
    expect(overdueRow.getByText("Overdue")).toBeInTheDocument()
    expect(overdueRow.getByText("QAR 30.00")).toBeInTheDocument()
    expect(overdueRow.getByText("Has returns")).toBeInTheDocument()

    const paidRow = rowFor("SI-2, Walk-in customer")
    expect(paidRow.getByText("Paid")).toBeInTheDocument()
    expect(paidRow.getAllByText(/Walk-in customer/).length).toBeGreaterThan(0)
    expect(paidRow.getByText("QAR 0.00")).toBeInTheDocument()

    // A cancelled sale says so in both chips and owes nothing.
    const reversedRow = rowFor("SI-1, QA Customer")
    expect(reversedRow.getAllByText("Cancelled")).toHaveLength(2)
    expect(reversedRow.queryByText("Paid")).not.toBeInTheDocument()
    expect(reversedRow.queryByText("QAR 0.00")).not.toBeInTheDocument()
    expect(shownInvoiceRows()).toHaveLength(4)
  })

  it("keeps New sale, the drafts and the download in the page's More menu", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices()
    await screen.findByRole("button", { name: "Open SI-4, QA Customer" })
    await user.click(
      screen.getByRole("button", { name: "More invoice actions" })
    )
    await user.click(await screen.findByRole("menuitem", { name: /^New sale/ }))
    expect(saleAction.open).toHaveBeenCalled()

    await user.click(
      screen.getByRole("button", { name: "More invoice actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Invoice drafts" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ view: "drafts" })
    )
    expect(
      await screen.findByRole("button", { name: "Open Maya Stores, PO-77" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("searchbox", { name: "Search drafts" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: "Search invoices or customers" })
    ).toBeNull()
    // The drafts keep the status tabs, Drafts open.
    expect(screen.getByRole("tab", { name: "Drafts" })).toHaveAttribute(
      "aria-selected",
      "true"
    )

    await user.click(
      screen.getByRole("button", { name: "More invoice actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Back to invoices" })
    )
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(
      await screen.findByRole("button", { name: "Open SI-4, QA Customer" })
    ).toBeInTheDocument()
  })

  it("shows an invoice in the peek from its row or a link and closes back to the list", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router, unmount } = renderInvoices("/invoices?q=SI")
    await user.click(
      await screen.findByRole("button", { name: "Open SI-4, QA Customer" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "SI",
        invoice: "si-4",
      })
    )
    const peek = await screen.findByRole("complementary", {
      name: "SI-4, invoice page",
    })
    expect(
      await within(peek).findByRole("navigation", { name: "Invoice actions" })
    ).toBeInTheDocument()
    expect(
      within(peek).getByRole("tablist", { name: "Invoice sections" })
    ).toBeInTheDocument()
    expect(
      within(peek).getByRole("list", { name: "Invoice properties" })
    ).toBeInTheDocument()
    // ⋯ holds the full page, the link and the register's actions.
    await user.click(
      within(peek).getByRole("button", { name: "More for SI-4" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Open invoice page" })
    ).toHaveAttribute("href", "/documents/si-4")
    expect(
      screen.getByRole("menuitem", { name: "Copy link" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("menuitem", { name: "Start return" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("menuitem", { name: "Copy link" })
      ).not.toBeInTheDocument()
    )
    await user.click(within(peek).getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "SI" })
    )

    await user.click(openButton("SI-2, Walk-in customer"))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "SI",
        invoice: "si-2",
      })
    )
    expect(
      await screen.findByRole("complementary", { name: "SI-2, invoice page" })
    ).toBeInTheDocument()

    // A link opened before the list loads: the document fills the menu.
    unmount()
    vi.unstubAllGlobals()
    stubRegister()
    renderInvoices("/invoices?invoice=si-3")
    const linked = await screen.findByRole("complementary", {
      name: "SI-3, invoice page",
    })
    await user.click(
      within(linked).getByRole("button", { name: "More for SI-3" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Start return" })
    ).toBeInTheDocument()
  })

  it("asks the server for the search a link carries and keeps it in the URL", async () => {
    const { pageRequests } = stubRegister()
    const { router } = renderInvoices("/invoices?q=SI-1")
    await waitFor(() =>
      expect(pageRequests.at(-1)).toMatchObject({
        scope: "sale",
        search: "si-1",
        offset: 0,
      })
    )
    expect(router.state.location.search).toMatchObject({ q: "SI-1" })
  })

  it("loads more rows under a server payment filter and explains an empty result", async () => {
    const many = Array.from({ length: 55 }, (_, index) =>
      summary({
        id: `si-${index + 1}`,
        doc_number: `SI-${String(index + 1).padStart(3, "0")}`,
        posted_at: new Date(
          Date.UTC(2026, 9, 1, 0, 0, 55 - index)
        ).toISOString(),
        payment_state: "overdue",
        outstanding_amount: "10.00",
      })
    )
    const { pageRequests } = stubRegister({ sales: many })
    const user = userEvent.setup()
    const first = renderInvoices("/invoices?payment=overdue")
    expect(
      await screen.findByRole("button", { name: "Open SI-050, QA Customer" })
    ).toBeInTheDocument()
    await waitFor(() => expect(shownInvoiceRows()).toHaveLength(50))
    await user.click(screen.getByRole("button", { name: "Load more" }))
    expect(
      await screen.findByRole("button", { name: "Open SI-055, QA Customer" })
    ).toBeInTheDocument()
    expect(shownInvoiceRows()).toHaveLength(55)
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull()
    expect(
      pageRequests
        .filter((request) => request.payment_state === "overdue")
        .map((request) => [request.offset, request.limit])
    ).toEqual([
      [0, 50],
      [50, 50],
    ])
    first.unmount()
    window.localStorage.clear()

    stubRegister({ sales: [paid] })
    renderInvoices("/invoices?payment=open")
    // Clear filters: register-empty tests.
    expect(
      await screen.findByRole("heading", { name: "No open invoices" })
    ).toBeInTheDocument()
  })

  it("leaves the figures, counts, Upcoming and totals out on a server without them", async () => {
    stubRegister()
    const { container } = renderInvoices()
    await screen.findByRole("button", { name: "Open SI-4, QA Customer" })
    const tabs = screen.getByRole("tablist", { name: "Invoice status" })
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["All ", "Drafts ", "Sent ", "Overdue ", "Paid "])
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Invoice figures" })
      ).toBeNull()
    )
    expect(container.querySelector("[data-slot=database-totals]")).toBeNull()
    // Rows are numbered all the same.
    expect(container.querySelector("[data-slot=row-number]")).toHaveTextContent(
      "1"
    )
  })

  it("shows the server's figures, tab counts and totals, and narrows by tab", async () => {
    const { pageRequests, totalsRequests } = stubRegister({ summary: true })
    const user = userEvent.setup()
    const { router, container } = renderInvoices()
    await screen.findByRole("button", { name: "Open SI-4, QA Customer" })

    const figures = await screen.findByRole("region", {
      name: "Invoice figures",
    })
    expect(figures).toHaveTextContent("Owed to youQAR 24,600.0012 invoices")
    expect(figures).toHaveTextContent("OverdueQAR 12,150.005 invoices")
    expect(figures).toHaveTextContent(
      "Collected this monthQAR 86,450.00+21% on November"
    )
    expect(figures).toHaveTextContent("Due in 30 daysQAR 12,450.003 invoices")

    const tabs = screen.getByRole("tablist", { name: "Invoice status" })
    expect(
      await within(tabs).findByRole("tab", { name: "Upcoming 3" })
    ).toBeInTheDocument()
    expect(within(tabs).getByRole("tab", { name: "All 238" })).toHaveAttribute(
      "aria-selected",
      "true"
    )

    const line = await waitFor(() => {
      const found = container.querySelector("[data-slot=database-totals]")
      expect(found).not.toBeNull()
      return found!
    })
    expect(line).toHaveTextContent("238 invoices · 4 shown")
    expect(line.querySelector("[data-col=total]")).toHaveTextContent(
      "QAR 412,880.00"
    )
    expect(line.querySelector("[data-col=outstanding]")).toHaveTextContent(
      "QAR 24,600.00"
    )

    await user.click(within(tabs).getByRole("tab", { name: "Overdue 5" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ status: "overdue" })
    )
    await waitFor(() =>
      expect(pageRequests.at(-1)?.payment_state).toBe("overdue")
    )
    await waitFor(() =>
      expect(totalsRequests.at(-1)?.get("payment_state")).toBe("overdue")
    )

    await user.click(within(tabs).getByRole("tab", { name: "Upcoming 3" }))
    await waitFor(() =>
      expect(pageRequests.at(-1)?.payment_state).toBe("due_soon")
    )

    await user.click(within(tabs).getByRole("tab", { name: "Drafts 4" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ view: "drafts" })
    )
    expect(
      await screen.findByRole("button", { name: "Open Maya Stores, PO-77" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "All 238" }))
    await waitFor(() => expect(router.state.location.search).toEqual({}))
  })

  it("leaves out the shown count when every invoice is on the page", async () => {
    stubRegister({ summary: true, totalsCount: 4 })
    const { container } = renderInvoices()
    await screen.findByRole("button", { name: "Open SI-4, QA Customer" })
    await waitFor(() => {
      const line = container.querySelector("[data-slot=database-totals]")
      expect(line).toHaveTextContent("4 invoices")
      expect(line).not.toHaveTextContent("shown")
    })
  })

  it("starts a blank invoice from a few words through the three New invoice steps", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices()
    await screen.findByRole("button", { name: "Open SI-4, QA Customer" })
    await user.click(screen.getByRole("button", { name: "New invoice" }))
    const dialog = await screen.findByRole("dialog", {
      name: "Who is this invoice for?",
    })
    expect(within(dialog).getByRole("progressbar")).toHaveAttribute(
      "aria-valuetext",
      "Step 1 of 3"
    )
    const next = within(dialog).getByRole("button", { name: "Next" })
    expect(next).toBeDisabled()
    const note = within(dialog).getByRole("textbox", {
      name: "Note for yourself",
    })
    expect(note).toHaveAccessibleDescription("Not printed on the invoice")
    await user.type(note, "Shop fit-out")
    await user.click(next)
    expect(
      await screen.findByRole("dialog", { name: "Pick a customer" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Next" }))
    const last = await screen.findByRole("dialog", {
      name: "How should it start?",
    })
    // No customer: only a blank invoice.
    expect(within(last).getAllByRole("radio")).toHaveLength(1)
    expect(
      within(last).getByRole("radio", { name: /Blank invoice/ })
    ).toBeChecked()
    await user.click(within(last).getByRole("button", { name: "Open invoice" }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/invoices/new")
    )
    expect(router.state.location.search).toEqual({ memo: "Shop fit-out" })
  })

  it("offers the customer's approved quotes and their sales on account, or only a blank invoice without the server", async () => {
    stubRegister({
      sources: {
        approved_quotes: [
          {
            work_item_id: "quote-9",
            number: "QT-000009",
            revision_number: 2,
            total: "4200.00",
            approved_at: null,
          },
        ],
        unpaid_counter_sales: { count: 2, total: "300.00" },
      },
    })
    const user = userEvent.setup()
    renderInvoices()
    await screen.findByRole("button", { name: "Open SI-4, QA Customer" })
    await user.click(screen.getByRole("button", { name: "New invoice" }))
    const dialog = await screen.findByRole("dialog", {
      name: "Who is this invoice for?",
    })
    await user.type(
      within(dialog).getByRole("combobox", { name: "Customer" }),
      "Maya"
    )
    await user.click(await screen.findByRole("option", { name: /Maya Stores/ }))
    await user.click(within(dialog).getByRole("button", { name: "Next" }))
    // With a customer and no words, the customer step is skipped.
    const last = await screen.findByRole("dialog", {
      name: "How should it start?",
    })
    expect(
      await within(last).findByRole("radio", {
        name: /From quote QT-000009 v2/,
      })
    ).toBeInTheDocument()
    expect(last).toHaveTextContent("2 sales are on the account (QAR 300.00).")
    expect(
      within(last).getByRole("link", { name: "See them on the customer" })
    ).toHaveAttribute("href", "/customers/cust1")
    expect(within(last).queryByRole("radio", { name: /Repairs/ })).toBeNull()

    // Picking the quote opens it for Convert to invoice; when it cannot be
    // read the dialog stays and says so.
    await user.click(
      within(last).getByRole("radio", { name: /From quote QT-000009 v2/ })
    )
    await user.click(
      within(last).getByRole("button", { name: "Convert to invoice" })
    )
    expect(await within(last).findByRole("alert")).toHaveTextContent(
      "The quote could not be opened. Try again."
    )
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([input]) =>
          (input as string).endsWith("/api/sales-work/quote-9")
        )
    ).toBe(true)
  })

  it("shows a board lane per payment state and takes payment when an owed card moves to Paid", async () => {
    const { pageRequests, receipts } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?view=board")
    const board = await screen.findByRole("group", {
      name: "Invoices by payment",
    })
    const openLane = within(board).getByRole("region", {
      name: "Payment: Open",
    })
    const overdueLane = within(board).getByRole("region", {
      name: "Payment: Overdue",
    })
    const paidLane = within(board).getByRole("region", {
      name: "Payment: Paid",
    })
    expect(
      await within(overdueLane).findByRole("button", { name: "Open SI-3" })
    ).toBeInTheDocument()
    expect(
      await within(paidLane).findByRole("button", { name: "Open SI-2" })
    ).toBeInTheDocument()
    expect(
      within(paidLane).queryByRole("button", { name: "Open SI-3" })
    ).toBeNull()
    // Each lane loads its own server pages.
    expect(
      [
        ...new Set(
          pageRequests.map((request) => request.payment_state).filter(Boolean)
        ),
      ].sort((left, right) => String(left).localeCompare(String(right)))
    ).toEqual(["open", "overdue", "paid"])

    // Overdue follows the due date, so that move only explains why.
    await moveCard(user, openLane, "SI-4", "Overdue")
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        "Invoices move to Overdue on their own once the due date passes."
      )
    )
    expect(screen.queryByRole("dialog")).toBeNull()

    await moveCard(user, openLane, "SI-4", "Paid")
    const sheet = await screen.findByRole("dialog", { name: "Take payment" })
    const amount = within(sheet).getByLabelText("Amount")
    expect(amount).toHaveValue("150.00")
    // Enter in the amount box never saves the payment.
    await user.type(amount, "{Enter}")
    await user.click(within(sheet).getByRole("button", { name: "Card" }))
    await user.click(
      within(sheet).getByRole("button", { name: "Save payment" })
    )
    expect(
      await within(sheet).findByText("Enter the card terminal reference.")
    ).toBeInTheDocument()
    expect(receipts).toEqual([])
    await user.type(
      within(sheet).getByLabelText("Terminal reference"),
      "APP-991{Enter}"
    )
    expect(receipts).toEqual([])
    // A third decimal says so instead of asking for an amount above zero.
    await user.clear(amount)
    await user.type(amount, "50.005")
    await user.click(
      within(sheet).getByRole("button", { name: "Save payment" })
    )
    expect(
      await within(sheet).findByText("Enter an amount with up to 2 decimals.")
    ).toBeInTheDocument()
    expect(receipts).toEqual([])
    // A part payment.
    await user.clear(amount)
    await user.type(amount, "50")
    await user.click(
      within(sheet).getByRole("button", { name: "Save payment" })
    )
    await waitFor(() => expect(receipts).toHaveLength(1))
    expect(receipts[0]).toEqual({
      period_id: "per1",
      party_id: "cust1",
      settlements: [
        {
          method: "card_terminal",
          amount: "50.00",
          terminal_reference: "APP-991",
        },
      ],
      allocations: [{ document_id: "si-4", amount: "50.00" }],
      idempotency_key: expect.stringMatching(/^board-payment-/),
    })
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Take payment" })
      ).not.toBeInTheDocument()
    )
    expect(toasts.success).toHaveBeenCalledWith("Payment saved.")

    // Taking payment again starts fresh from what is owed: no earlier
    // amount, method or terminal reference.
    await moveCard(user, openLane, "SI-4", "Paid")
    const reopened = await screen.findByRole("dialog", { name: "Take payment" })
    expect(within(reopened).getByLabelText("Amount")).toHaveValue("150.00")
    expect(within(reopened).queryByLabelText("Terminal reference")).toBeNull()
    // Unchanged, closing needs no question (the discard prompt:
    // form-sheet.test.tsx).
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Take payment" })
      ).not.toBeInTheDocument()
    )

    await user.click(
      within(overdueLane).getByRole("button", { name: "Open SI-3" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ invoice: "si-3" })
    )
  })

  it("holds the page while a payment could not be confirmed", async () => {
    const { receipts } = stubRegister({ unclearPayments: 1 })
    const user = userEvent.setup()
    renderInvoices("/invoices?view=board")
    const openLane = await screen.findByRole("region", {
      name: "Payment: Open",
    })
    await moveCard(user, openLane, "SI-4", "Paid")
    const sheet = await screen.findByRole("dialog", { name: "Take payment" })
    await user.click(
      within(sheet).getByRole("button", { name: "Save payment" })
    )
    const again = await within(sheet).findByRole("button", {
      name: "Try again",
    })
    expect(hasRetainedPosting()).toBe(true)
    await user.click(again)
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Take payment" })).toBeNull()
    )
    // The same payment, once confirmed, lets the page go.
    expect(receipts[1]).toEqual(receipts[0])
    expect(hasRetainedPosting()).toBe(false)
  })

  it("shows no invoice rows under the Returns view while its own rows load", async () => {
    let hold: Promise<void> | undefined
    const { pageRequests } = stubRegister({ holdPage: () => hold })
    const user = userEvent.setup()
    renderInvoices("/invoices")
    expect(
      await screen.findByRole("button", { name: "Open SI-4, QA Customer" })
    ).toBeInTheDocument()

    let release!: () => void
    hold = new Promise<void>((resolve) => {
      release = resolve
    })
    await openSavedView(user, "Returns")
    await waitFor(() =>
      expect(pageRequests.at(-1)).toMatchObject({
        scope: "sale_return",
        payment_state: null,
      })
    )
    // Invoices are not kept, dimmed, under the Returns view.
    expect(shownInvoiceRows()).toHaveLength(0)
    release()
    expect(
      await screen.findByRole("button", { name: "Open SR-1, QA Customer" })
    ).toBeInTheDocument()
  })

  it("offers New invoice on a first-use Invoices and leads an empty Returns back to the invoices", async () => {
    stubRegister({ sales: [], returns: [] })
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices")
    const first = await screen.findByRole("heading", {
      name: "No invoices yet",
    })
    await user.click(
      within(first.closest("[data-slot=empty]") as HTMLElement).getByRole(
        "button",
        { name: "New invoice" }
      )
    )
    expect(
      await screen.findByText("Who is this invoice for?")
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")

    await openSavedView(user, "Returns")
    await screen.findByRole("heading", { name: "No returns yet" })
    await user.click(screen.getByRole("button", { name: "Browse invoices" }))
    expect(
      await screen.findByRole("heading", { name: "No invoices yet" })
    ).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.search).toEqual({}))
  })

  it("starts a return from the peek's ⋯ menu or a returnFor link and keeps the register behind it", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router, unmount } = renderInvoices("/invoices?q=SI")
    await user.click(
      await screen.findByRole("button", { name: "Open SI-4, QA Customer" })
    )
    const peek = await screen.findByRole("complementary", {
      name: "SI-4, invoice page",
    })
    await user.click(
      within(peek).getByRole("button", { name: "More for SI-4" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Start return" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "SI",
        returnFor: "si-4",
      })
    )
    expect(
      await screen.findByRole("dialog", { name: "Return for SI-4" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "SI" })
    )
    expect(
      screen.getByRole("searchbox", { name: "Search invoices or customers" })
    ).toHaveValue("SI")
    unmount()

    const linked = renderInvoices("/invoices?returnFor=si-4")
    expect(
      await screen.findByRole("dialog", { name: "Return for SI-4" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(linked.router.state.location.search).toEqual({}))
  })
})
