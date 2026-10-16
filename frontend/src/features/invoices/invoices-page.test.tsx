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
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { DocumentSummary } from "@/lib/types"
import { InvoicesPage } from "./invoices-page"
import { validateInvoicesSearch, type InvoicesSearch } from "./invoice-search"
import { registerBusinessDay } from "./invoice-register"

const saleAction = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock("@/features/sell/use-new-sale", () => ({
  useNewSale: () => ({ openSale: saleAction.open, warmSale: vi.fn() }),
}))

vi.mock("@/lib/auth", () => ({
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
  offset: number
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

/** Server payment filter rules: open is unpaid or partly paid, never overdue. */
function matchesServerPayment(row: DocumentSummary, filter: string | null) {
  if (!filter) return true
  if (filter === "open")
    return (
      row.payment_state === "unpaid" || row.payment_state === "partially_paid"
    )
  return row.payment_state === filter
}

function stubRegister({
  sales = [unpaid, overdue, paid, reversed],
  returns = [saleReturn],
  salesSummary = () => json(SALES_SUMMARY),
}: {
  sales?: DocumentSummary[]
  returns?: DocumentSummary[]
  salesSummary?: (url: URL) => Response | Promise<Response>
} = {}) {
  const pageRequests: PageRequest[] = []
  const summaryRequests: URL[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = String(input)
      if (url.startsWith("/api/documents/sales-summary")) {
        const parsed = new URL(url, "http://localhost")
        summaryRequests.push(parsed)
        return salesSummary(parsed)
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
          offset,
        })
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
      if (url.endsWith("/api/parties")) return json([])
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
          lines: [],
          journal_lines: [],
          settlements: [],
        })
      }
      return json([])
    })
  )
  return { pageRequests, summaryRequests }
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
    path: "/parties/$partyId",
    component: () => <p>Party page</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      invoicesRoute,
      documentRoute,
      draftRoute,
      partyRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  return { ...render(<RouterProvider router={router} />), router }
}

/** The date filter lives in the header's Filters popover. */
async function openFilters(user: ReturnType<typeof userEvent.setup>) {
  if (screen.queryByRole("dialog", { name: "Filters" })) return
  await user.click(screen.getByRole("button", { name: /^Filters/ }))
  await screen.findByRole("dialog", { name: "Filters" })
}

function rowFor(number: string) {
  const link = screen.getByRole("link", { name: number })
  const row = link.closest("tr")
  if (!row) throw new Error(`No row for ${number}`)
  return within(row)
}

describe("invoice register helpers", () => {
  it("uses the recorded business date before the Qatar posting day", () => {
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
  })

  it("keeps defaults out of the URL and rejects unknown values", () => {
    expect(validateInvoicesSearch({})).toEqual({})
    expect(
      validateInvoicesSearch({
        tab: "archive",
        payment: "late",
        date: "yesterday",
        q: " ",
      })
    ).toEqual({})
    expect(validateInvoicesSearch({ tab: "drafts" })).toEqual({ tab: "drafts" })
    expect(
      validateInvoicesSearch({
        tab: "returns",
        payment: "overdue",
        date: "today",
        q: "SI",
        returnFor: "si-1",
      })
    ).toEqual({
      tab: "returns",
      payment: "overdue",
      date: "today",
      q: "SI",
      returnFor: "si-1",
    })
  })
})

describe("InvoicesPage", () => {
  it("shows document and payment badges, due dates and live outstanding amounts", async () => {
    stubRegister()
    renderInvoices()
    expect(
      await screen.findByRole("heading", { name: "Invoices" })
    ).toBeInTheDocument()
    await screen.findByRole("link", { name: "SI-4" })
    const table = screen.getByRole("table", { name: "Invoices" })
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
      "Actions",
    ])

    const unpaidRow = rowFor("SI-4")
    expect(unpaidRow.getByText("Unpaid")).toBeInTheDocument()
    expect(unpaidRow.getByText("Saved")).toBeInTheDocument()
    expect(unpaidRow.getByText("18 Oct 2099")).toBeInTheDocument()
    expect(unpaidRow.getAllByText("QAR 150.00")).toHaveLength(2)
    expect(screen.getByRole("link", { name: "SI-4" })).toHaveAttribute(
      "href",
      "/documents/si-4"
    )

    const overdueRow = rowFor("SI-3")
    expect(overdueRow.getByText("Overdue")).toBeInTheDocument()
    expect(overdueRow.getByText("QAR 30.00")).toBeInTheDocument()
    expect(overdueRow.getAllByText("Has returns").length).toBeGreaterThan(0)

    const paidRow = rowFor("SI-2")
    expect(paidRow.getByText("Paid")).toBeInTheDocument()
    expect(paidRow.getAllByText(/Walk-in customer/).length).toBeGreaterThan(0)
    expect(paidRow.getByText("QAR 0.00")).toBeInTheDocument()

    const reversedRow = rowFor("SI-1")
    expect(reversedRow.getAllByText("Cancelled").length).toBeGreaterThan(0)
    expect(reversedRow.queryByText("Paid")).not.toBeInTheDocument()
    expect(reversedRow.queryByText("Unavailable")).not.toBeInTheDocument()
    expect(reversedRow.queryByText("QAR 0.00")).not.toBeInTheDocument()
    expect(screen.getByText("4 invoices loaded")).toBeInTheDocument()
    expect(screen.queryByText(/total outstanding/i)).not.toBeInTheDocument()
  })

  it("shows server totals as summary cards that set and clear the payment filter", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices()
    await screen.findByRole("link", { name: "SI-4" })
    const totals = screen.getByRole("region", { name: "Invoice totals" })
    const open = within(totals).getByRole("button", { name: "Open invoices" })
    const overdueCard = within(totals).getByRole("button", {
      name: "Overdue invoices",
    })
    const paidCard = within(totals).getByRole("button", {
      name: "Paid invoices",
    })
    await waitFor(() =>
      expect(open).toHaveAccessibleDescription(
        "QAR 150.00 still owed, 1 invoice"
      )
    )
    expect(overdueCard).toHaveAccessibleDescription(
      "QAR 30.00 still owed, 1 invoice"
    )
    expect(paidCard).toHaveAccessibleDescription(
      "QAR 100.00 fully paid, 1 invoice"
    )
    for (const card of [open, overdueCard, paidCard])
      expect(card).toHaveAttribute("aria-pressed", "false")
    // The old loaded-rows toggle group is gone.
    expect(screen.queryByRole("group", { name: "Payment" })).toBeNull()

    await user.click(overdueCard)
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ payment: "overdue" })
    )
    expect(overdueCard).toHaveAttribute("aria-pressed", "true")
    expect(
      await screen.findByText("1 overdue invoice loaded")
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "SI-3" })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "SI-4" })).not.toBeInTheDocument()
    expect(pageRequests.at(-1)).toMatchObject({
      scope: "sale",
      payment_state: "overdue",
      offset: 0,
    })
    expect(screen.queryByText(/loaded invoices that/)).toBeNull()

    await user.click(open)
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ payment: "open" })
    )
    // Open excludes overdue, matching the server rule.
    expect(
      await screen.findByRole("link", { name: "SI-4" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "SI-3" })).not.toBeInTheDocument()

    await user.click(open)
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(
      await screen.findByRole("link", { name: "SI-1" })
    ).toBeInTheDocument()
    expect(pageRequests.at(-1)?.payment_state).toBeNull()
  })

  it("maps the date filter to the summary range and notes that search does not narrow totals", async () => {
    const { summaryRequests } = stubRegister()
    const user = userEvent.setup()
    renderInvoices("/invoices?q=SI")
    await screen.findByRole("link", { name: "SI-4" })
    expect(summaryRequests[0].searchParams.get("date_from")).toBeNull()
    expect(
      await screen.findByText(
        "Totals for all dates; search does not narrow them. Cancelled invoices are not counted."
      )
    ).toBeInTheDocument()
    await openFilters(user)
    await user.click(screen.getByRole("combobox", { name: "Filter by date" }))
    await user.click(await screen.findByRole("option", { name: "Today" }))
    await waitFor(() => expect(summaryRequests.length).toBe(2))
    const today = summaryRequests[1].searchParams
    expect(today.get("date_from")).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(today.get("date_to")).toBe(today.get("date_from"))
  })

  it("keeps the table and the card filters working when totals fail", async () => {
    let attempts = 0
    stubRegister({
      salesSummary: () => {
        attempts += 1
        return attempts === 1
          ? json({ error: { code: "internal", message: "Down" } }, 500)
          : json(SALES_SUMMARY)
      },
    })
    const user = userEvent.setup()
    const { router } = renderInvoices()
    await screen.findByRole("link", { name: "SI-4" })
    expect(
      await screen.findByText(
        /Totals could not be loaded; the list below is unaffected\./
      )
    ).toBeInTheDocument()
    const totals = screen.getByRole("region", { name: "Invoice totals" })
    expect(within(totals).getAllByText("Unavailable")).toHaveLength(3)
    expect(within(totals).queryByText(/QAR/)).toBeNull()
    await user.click(
      within(totals).getByRole("button", { name: "Paid invoices" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ payment: "paid" })
    )
    await user.click(screen.getByRole("button", { name: "Retry totals" }))
    expect(await within(totals).findByText("QAR 100.00")).toBeInTheDocument()
  })

  it("pages exactly under a server payment filter and explains an empty result", async () => {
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
    expect(await screen.findByRole("link", { name: "SI-050" })).toBeVisible()
    expect(screen.getByText("50 overdue invoices loaded")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Load more invoices" }))
    expect(await screen.findByRole("link", { name: "SI-055" })).toBeVisible()
    expect(
      pageRequests.map((request) => [request.offset, request.payment_state])
    ).toEqual([
      [0, "overdue"],
      [50, "overdue"],
    ])
    first.unmount()

    stubRegister({ sales: [paid] })
    renderInvoices("/invoices?payment=open")
    expect(
      await screen.findByRole("heading", { name: "No open invoices" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(
      await screen.findByRole("link", { name: "SI-2" })
    ).toBeInTheDocument()
  })

  it("loads invoices past the first page", async () => {
    const many = Array.from({ length: 55 }, (_, index) =>
      summary({
        id: `si-${index + 1}`,
        doc_number: `SI-${String(index + 1).padStart(3, "0")}`,
      })
    )
    stubRegister({ sales: many })
    renderInvoices()
    expect(await screen.findByRole("link", { name: "SI-050" })).toBeVisible()
    expect(screen.queryByRole("link", { name: "SI-051" })).toBeNull()
    expect(screen.getByText("50 invoices loaded")).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole("button", { name: "Load more invoices" })
    )
    expect(await screen.findByRole("link", { name: "SI-055" })).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Load more invoices" })
    ).not.toBeInTheDocument()
  })

  it("keeps the tab, search, date and payment filter in the URL", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?tab=returns&q=SR")
    const search = await screen.findByRole("textbox", {
      name: "Search invoices or customers",
    })
    expect(search).toHaveValue("SR")
    expect(screen.getByRole("tab", { name: "Returns" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(
      await screen.findByRole("link", { name: "SR-1" })
    ).toBeInTheDocument()
    const table = screen.getByRole("table", { name: "Returns" })
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent)
    expect(headers).toEqual([
      "Return",
      "Customer",
      "Date",
      "Status",
      "Total",
      "Actions",
    ])
    expect(screen.queryByRole("region", { name: "Invoice totals" })).toBeNull()

    await user.click(screen.getByRole("tab", { name: "Invoices" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "SR" })
    )
    await user.clear(search)
    await user.type(search, "SI-4")
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "SI-4" })
    )
    await openFilters(user)
    await user.click(screen.getByRole("combobox", { name: "Filter by date" }))
    await user.click(await screen.findByRole("option", { name: "Today" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "SI-4",
        date: "today",
      })
    )
    // The applied date shows on the Filters button and as a removable chip.
    expect(
      screen.getByRole("button", { name: "Filters (1 applied)" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Clear date filter: Today" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(pageRequests.at(-1)).toMatchObject({
        scope: "sale",
        search: "si-4",
      })
    )
    expect(pageRequests.at(-1)?.date_from).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    await act(async () => {
      await router.navigate({ to: "/invoices", search: {} })
    })
    await waitFor(() => expect(search).toHaveValue(""))
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Clear date filter: Today" })
    ).toBeNull()
    await openFilters(user)
    expect(
      screen.getByRole("combobox", { name: "Filter by date" })
    ).toHaveTextContent("All dates")
  })

  it("shows open drafts in the Drafts tab with its own search and the same tabs", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?payment=overdue")
    await screen.findByRole("link", { name: "SI-3" })
    await user.click(screen.getByRole("tab", { name: "Drafts" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ tab: "drafts" })
    )
    expect(
      await screen.findByRole("link", { name: "Maya Stores" })
    ).toHaveAttribute("href", "/invoices/drafts/draft-1")
    expect(
      screen.getByRole("textbox", { name: "Search drafts" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("textbox", { name: "Search invoices or customers" })
    ).toBeNull()
    expect(screen.queryByRole("region", { name: "Invoice totals" })).toBeNull()
    // Drafts have no date filter, so the header shows no Filters button.
    expect(screen.queryByRole("button", { name: /^Filters/ })).toBeNull()
    const requestsBefore = pageRequests.length
    await user.click(screen.getByRole("tab", { name: "Returns" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ tab: "returns" })
    )
    expect(
      await screen.findByRole("link", { name: "SR-1" })
    ).toBeInTheDocument()
    expect(pageRequests.length).toBeGreaterThan(requestsBefore)
  })

  it("separates an empty register from a search with no matches", async () => {
    stubRegister({ sales: [] })
    const user = userEvent.setup()
    const { router } = renderInvoices()
    expect(
      await screen.findByRole("heading", { name: "No invoices yet" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull()
    // First run: the header keeps New invoice; the empty state offers the
    // secondary counter sale instead of repeating the primary action.
    expect(screen.getAllByRole("link", { name: "New invoice" })).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: "New sale" }))
    expect(saleAction.open).toHaveBeenCalledOnce()
    await user.type(
      screen.getByRole("textbox", { name: "Search invoices or customers" }),
      "missing"
    )
    expect(
      await screen.findByRole("heading", { name: "No matching invoices" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(
      screen.getByRole("textbox", { name: "Search invoices or customers" })
    ).toHaveValue("")
  })

  it("starts a return from the row Actions menu and keeps the register behind it", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?q=SI")
    await screen.findByRole("link", { name: "SI-4" })
    await user.click(screen.getByRole("button", { name: "Actions for SI-4" }))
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
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Choose return items" })
      ).toHaveFocus()
    )
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "SI" })
    )
    expect(
      screen.getByRole("textbox", { name: "Search invoices or customers" })
    ).toHaveValue("SI")
  })

  it("keeps Start return visible but disabled with a reason for reversed invoices", async () => {
    stubRegister()
    const user = userEvent.setup()
    renderInvoices()
    await screen.findByRole("link", { name: "SI-1" })
    await user.click(screen.getByRole("button", { name: "Actions for SI-1" }))
    const item = await screen.findByRole("menuitem", { name: /Start return/ })
    expect(item).toHaveAttribute("aria-disabled", "true")
    expect(item).toHaveTextContent("Cancelled invoices cannot be returned")
    expect(
      screen.getByRole("menuitem", { name: /View or print invoice/ })
    ).toHaveAttribute("href", "/documents/si-1")
  })

  it("opens the guided return from returnFor and clears it when closed", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?returnFor=si-4")
    expect(
      await screen.findByRole("dialog", { name: "Return for SI-4" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(router.state.location.search).toEqual({}))
  })

  it("links New invoice to the editor and keeps the counter sale in More actions", async () => {
    // Tabs: Invoices, Drafts, Returns in that order.
    stubRegister()
    const user = userEvent.setup()
    renderInvoices()
    expect(
      await screen.findByRole("link", { name: "New invoice" })
    ).toHaveAttribute("href", "/invoices/new")
    await user.click(
      screen.getByRole("button", { name: "More invoice actions" })
    )
    await user.click(await screen.findByRole("menuitem", { name: /New sale/ }))
    expect(saleAction.open).toHaveBeenCalled()
  })
})
