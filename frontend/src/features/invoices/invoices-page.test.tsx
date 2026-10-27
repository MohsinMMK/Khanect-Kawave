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
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { DocumentSummary } from "@/lib/types"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { InvoicesPage } from "./invoices-page"
import { validateInvoicesSearch, type InvoicesSearch } from "./invoice-search"
import { registerBusinessDay } from "./invoice-register"

const saleAction = vi.hoisted(() => ({ open: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast: toasts }))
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
}: {
  sales?: DocumentSummary[]
  returns?: DocumentSummary[]
  salesSummary?: (url: URL) => Response | Promise<Response>
  /** Delays a page answer until the returned promise settles. */
  holdPage?: (sort: string | null) => Promise<void> | undefined
} = {}) {
  const pageRequests: PageRequest[] = []
  const summaryRequests: URL[] = []
  const receipts: unknown[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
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
        return json({ id: "rc-1", doc_type: "receipt" }, 201)
      }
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
          original_on_account: row?.total ?? "0.00",
          lines: [],
          journal_lines: [],
          settlements: [],
        })
      }
      return json([])
    })
  )
  return { pageRequests, summaryRequests, receipts }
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

/** Date and payment filters live in the header's Filters popover. */
async function openFilters(user: ReturnType<typeof userEvent.setup>) {
  if (screen.queryByRole("dialog", { name: "Filters" })) return
  await user.click(screen.getByRole("button", { name: /^Filters/ }))
  await screen.findByRole("dialog", { name: "Filters" })
}

/** Each invoice number is a button that shows the invoice in the side panel. */
function numberButton(number: string) {
  return screen.getByRole("button", { name: `Show ${number}` })
}

function rowFor(number: string) {
  const row = numberButton(number).closest("tr")
  if (!row) throw new Error(`No row for ${number}`)
  return within(row)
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
        view: "list",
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
  it("shows document and payment badges, due dates and live outstanding amounts", async () => {
    stubRegister()
    renderInvoices()
    expect(
      await screen.findByRole("heading", { name: "Invoices" })
    ).toBeInTheDocument()
    await screen.findByRole("button", { name: "Show SI-4" })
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
    ])

    const unpaidRow = rowFor("SI-4")
    expect(unpaidRow.getByText("Unpaid")).toBeInTheDocument()
    expect(unpaidRow.getByText("Saved")).toBeInTheDocument()
    expect(unpaidRow.getByText("18 Oct 2099")).toBeInTheDocument()
    expect(unpaidRow.getAllByText("QAR 150.00")).toHaveLength(2)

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
    expect(screen.getAllByRole("button", { name: /^Show SI-/ })).toHaveLength(4)
    // The row count is not repeated under the table.
    expect(screen.queryByText(/ loaded$/)).toBeNull()
    // Totals live in the Overview view.
    expect(screen.queryByRole("region", { name: "Invoice totals" })).toBeNull()
  })

  it("shows an invoice in the side panel from its number, its row or a link and closes back to the list", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router, unmount } = renderInvoices("/invoices?q=SI")
    await user.click(await screen.findByRole("button", { name: "Show SI-4" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "SI",
        invoice: "si-4",
      })
    )
    const panel = await screen.findByRole("dialog", { name: "SI-4" })
    expect(panel).toHaveAccessibleDescription("QA Customer")
    expect(
      within(panel).getByRole("navigation", { name: "Invoice actions" })
    ).toBeInTheDocument()
    expect(
      within(panel).getByRole("tablist", { name: "Invoice sections" })
    ).toBeInTheDocument()
    // More holds the full page, the link and the register's actions.
    await user.click(
      within(panel).getByRole("button", { name: "More invoice actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Open invoice page" })
    ).toHaveAttribute("href", "/documents/si-4")
    expect(
      screen.getByRole("menuitem", { name: "Copy link" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Start return" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("menuitem", { name: "Copy link" })
      ).not.toBeInTheDocument()
    )
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "SI" })
    )

    // A click anywhere on the row opens it too.
    await user.click(rowFor("SI-2").getByText("Paid"))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "SI",
        invoice: "si-2",
      })
    )
    expect(
      await screen.findByRole("dialog", { name: "SI-2" })
    ).toBeInTheDocument()
    // The open panel hides the list from assistive tech; the row stays marked.
    expect(
      screen
        .getByRole("button", { name: "Show SI-2", hidden: true })
        .closest("tr")
    ).toHaveAttribute("data-state", "selected")

    // A link opened before the list loads: the document fills the menu.
    unmount()
    vi.unstubAllGlobals()
    stubRegister()
    renderInvoices("/invoices?invoice=si-3")
    const linked = await screen.findByRole("dialog", { name: "SI-3" })
    await user.click(
      within(linked).getByRole("button", { name: "More invoice actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Start return" })
    ).toBeInTheDocument()
  })

  it("filters by several payment states from the Filters popover", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices()
    await screen.findByRole("button", { name: "Show SI-4" })
    await openFilters(user)
    const dialog = screen.getByRole("dialog", { name: "Filters" })
    // Each state shows its server count and amount.
    expect(await within(dialog).findByText("QAR 30.00")).toBeInTheDocument()
    await user.click(within(dialog).getByRole("checkbox", { name: /Overdue/ }))
    await user.click(within(dialog).getByRole("checkbox", { name: /Paid/ }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ payment: "overdue,paid" })
    )
    await waitFor(() =>
      expect(pageRequests.at(-1)).toMatchObject({
        scope: "sale",
        payment_state: "overdue,paid",
        offset: 0,
      })
    )
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^Show SI-/ })).toHaveLength(
        2
      )
    )
    expect(screen.queryByRole("button", { name: "Show SI-4" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Filters (2 applied)" })
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: "Clear overdue filter: Overdue" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ payment: "paid" })
    )
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^Show SI-/ })).toHaveLength(
        1
      )
    )
  })

  it("shows server totals on Overview for the chosen dates; a card opens the List filtered to it", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router, unmount } = renderInvoices("/invoices?view=overview")
    const totals = await screen.findByRole("region", {
      name: "Invoice totals",
    })
    const open = within(totals).getByRole("button", { name: "Open invoices" })
    await waitFor(() =>
      expect(open).toHaveAccessibleDescription(
        "QAR 150.00 still owed, 1 invoice"
      )
    )
    expect(
      within(totals).getByRole("button", { name: "Overdue invoices" })
    ).toHaveAccessibleDescription("QAR 30.00 still owed, 1 invoice")
    expect(
      within(totals).getByRole("button", { name: "Paid invoices" })
    ).toHaveAccessibleDescription("QAR 100.00 fully paid, 1 invoice")
    const split = screen.getByRole("region", {
      name: "Invoices by payment status",
    })
    // Overdue is recoverable: warning tones, never destructive.
    expect(split.querySelector(".bg-warning")).not.toBeNull()
    expect(split.querySelector(".bg-destructive")).toBeNull()
    expect(split.querySelector(".text-destructive")).toBeNull()
    const dueNext = screen.getByRole("region", { name: "Due next" })
    expect(
      await within(dueNext).findByRole("button", { name: /SI-3/ })
    ).toBeInTheDocument()
    expect(within(dueNext).queryByRole("button", { name: /SI-2/ })).toBeNull()
    expect(pageRequests).toContainEqual(
      expect.objectContaining({
        payment_state: "overdue,open",
        sort: "due_asc",
        limit: 5,
      })
    )
    // Overview shows everything, so it has no View menu.
    expect(
      screen.queryByRole("button", { name: /^Display options/ })
    ).toBeNull()

    await user.click(
      within(totals).getByRole("button", { name: "Overdue invoices" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ payment: "overdue" })
    )
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^Show SI-/ })).toHaveLength(
        1
      )
    )
    expect(numberButton("SI-3")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Show SI-4" })).toBeNull()

    // The date filter sets the totals' range; search does not narrow them.
    unmount()
    vi.unstubAllGlobals()
    const { summaryRequests } = stubRegister()
    renderInvoices("/invoices?view=overview&q=SI")
    expect(
      await screen.findByText(
        "Totals for all dates; search does not narrow them. Cancelled invoices are not counted."
      )
    ).toBeInTheDocument()
    expect(summaryRequests[0].searchParams.get("date_from")).toBeNull()
    const before = summaryRequests.length
    await openFilters(user)
    await user.click(screen.getByRole("combobox", { name: "Date" }))
    await user.click(await screen.findByRole("option", { name: "Today" }))
    await waitFor(() => expect(summaryRequests.length).toBeGreaterThan(before))
    const today = summaryRequests.at(-1)!.searchParams
    expect(today.get("date_from")).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(today.get("date_to")).toBe(today.get("date_from"))
  })

  it("keeps Overview usable when totals fail and retries them", async () => {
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
    const { router } = renderInvoices("/invoices?view=overview")
    expect(
      await screen.findByText(
        /Totals could not be loaded; the list below is unaffected\./
      )
    ).toBeInTheDocument()
    const totals = screen.getByRole("region", { name: "Invoice totals" })
    expect(within(totals).getAllByText("Unavailable")).toHaveLength(3)
    expect(within(totals).queryByText(/QAR/)).toBeNull()
    await user.click(screen.getByRole("button", { name: "Retry totals" }))
    expect(await within(totals).findByText("QAR 100.00")).toBeInTheDocument()
    await user.click(
      within(totals).getByRole("button", { name: "Paid invoices" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ payment: "paid" })
    )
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
    // Without a measurable page the pager falls back to 25 rows.
    expect(
      await screen.findByRole("button", { name: "Show SI-025" })
    ).toBeVisible()
    expect(screen.getAllByRole("button", { name: /^Show SI-/ })).toHaveLength(
      25
    )
    expect(screen.getByText("1–25")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Next page" }))
    expect(
      await screen.findByRole("button", { name: "Show SI-050" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Next page" }))
    expect(
      await screen.findByRole("button", { name: "Show SI-055" })
    ).toBeVisible()
    expect(screen.getAllByRole("button", { name: /^Show SI-/ })).toHaveLength(5)
    expect(screen.getByRole("button", { name: "Next page" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(
      pageRequests.map((request) => [request.offset, request.payment_state])
    ).toEqual([
      [0, "overdue"],
      [25, "overdue"],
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
      await screen.findByRole("button", { name: "Show SI-2" })
    ).toBeInTheDocument()
  })

  it("keeps the view, search, date and payment filter in the URL", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?view=returns&q=SR")
    expect(
      await screen.findByRole("textbox", {
        name: "Search returns or customers",
      })
    ).toHaveValue("SR")
    expect(screen.getByRole("tab", { name: "Returns" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(
      await screen.findByRole("button", { name: "Show SR-1" })
    ).toBeInTheDocument()
    const table = screen.getByRole("table", { name: "Returns" })
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent)
    expect(headers).toEqual(["Return", "Customer", "Date", "Status", "Total"])
    // Returns carry no payment state, so the filter offers none.
    await openFilters(user)
    expect(screen.queryByRole("checkbox", { name: /Overdue/ })).toBeNull()
    await user.keyboard("{Escape}")

    await user.click(screen.getByRole("tab", { name: "List" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "SR" })
    )
    const search = screen.getByRole("textbox", {
      name: "Search invoices or customers",
    })
    await user.clear(search)
    await user.type(search, "SI-4")
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: "SI-4" })
    )
    await openFilters(user)
    await user.click(screen.getByRole("combobox", { name: "Date" }))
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
    expect(screen.getByRole("combobox", { name: "Date" })).toHaveTextContent(
      "All dates"
    )
  })

  it("adds and removes views from the + View picker and remembers the tabs", async () => {
    stubRegister()
    const user = userEvent.setup()
    const first = renderInvoices()
    await screen.findByRole("button", { name: "Show SI-4" })
    const tabNames = () =>
      within(screen.getByRole("tablist", { name: "Invoice views" }))
        .getAllByRole("tab")
        .map((tab) => tab.getAttribute("aria-label"))
    expect(tabNames()).toEqual(["List", "Board", "Drafts", "Returns"])

    await user.click(
      screen.getByRole("button", { name: "Add or remove views" })
    )
    const find = await screen.findByRole("searchbox", { name: "Find a view" })
    await user.type(find, "group")
    expect(screen.queryByRole("button", { name: "Add Board view" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Add Grouped view" }))
    await waitFor(() =>
      expect(first.router.state.location.search).toEqual({ view: "grouped" })
    )
    expect(screen.getByRole("tab", { name: "Grouped" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(
      await screen.findByRole("button", { name: "Collapse Overdue" })
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: "Add or remove views" })
    )
    await user.click(
      await screen.findByRole("button", { name: "Remove Board tab" })
    )
    expect(screen.queryByRole("tab", { name: "Board" })).toBeNull()
    expect(
      await screen.findByRole("button", { name: "Add Board view" })
    ).toBeInTheDocument()
    const kept = tabNames()
    expect(kept).toEqual(
      expect.arrayContaining(["List", "Grouped", "Drafts", "Returns"])
    )
    expect(kept).toHaveLength(4)
    first.unmount()

    // The tab set stays in this browser.
    renderInvoices()
    await screen.findByRole("button", { name: "Show SI-4" })
    expect(tabNames()).toEqual(kept)
  })

  it("shows a board column per payment state and takes payment when an owed card is dragged to Paid", async () => {
    const { pageRequests, receipts } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?view=board")
    const board = await screen.findByRole("region", { name: "Invoice board" })
    const openColumn = within(board).getByRole("region", {
      name: "Open invoices",
    })
    const overdueColumn = within(board).getByRole("region", {
      name: "Overdue invoices",
    })
    const paidColumn = within(board).getByRole("region", {
      name: "Paid invoices",
    })
    expect(
      await within(overdueColumn).findByRole("button", { name: /Show SI-3/ })
    ).toBeInTheDocument()
    expect(overdueColumn.querySelector("svg")).toHaveClass(
      "text-warning-foreground"
    )
    // A paid card does not drag: a payment is never undone by moving it.
    const paidCard = (
      await within(paidColumn).findByRole("button", { name: /Show SI-2/ })
    ).closest("li") as HTMLElement
    expect(paidCard).not.toHaveAttribute("draggable")
    expect(
      within(paidColumn).queryByRole("button", { name: /SI-3/ })
    ).toBeNull()
    expect(
      pageRequests
        .map((request) => request.payment_state)
        .filter(Boolean)
        .sort((left, right) => String(left).localeCompare(String(right)))
    ).toEqual(["open", "overdue", "paid"])

    const card = (
      await within(openColumn).findByRole("button", { name: /Show SI-4/ })
    ).closest("li") as HTMLElement
    expect(card).toHaveAttribute("draggable", "true")
    const dataTransfer = {
      setData: vi.fn(),
      effectAllowed: "",
      dropEffect: "",
    }
    fireEvent.dragStart(card, { dataTransfer })
    expect(paidColumn).toHaveAttribute("data-drop", "allowed")
    expect(overdueColumn).toHaveAttribute("data-drop", "refused")
    fireEvent.dragOver(overdueColumn, { dataTransfer })
    fireEvent.drop(overdueColumn, { dataTransfer })
    expect(toasts.error).toHaveBeenCalledWith(
      "Invoices move to Overdue on their own once the due date passes."
    )
    expect(screen.queryByRole("dialog")).toBeNull()

    fireEvent.dragStart(card, { dataTransfer })
    fireEvent.dragOver(paidColumn, { dataTransfer })
    fireEvent.drop(paidColumn, { dataTransfer })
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
    const again = (
      await within(openColumn).findByRole("button", { name: /Show SI-4/ })
    ).closest("li") as HTMLElement
    fireEvent.dragStart(again, { dataTransfer })
    fireEvent.dragOver(paidColumn, { dataTransfer })
    fireEvent.drop(paidColumn, { dataTransfer })
    const reopened = await screen.findByRole("dialog", { name: "Take payment" })
    expect(within(reopened).getByLabelText("Amount")).toHaveValue("150.00")
    expect(within(reopened).queryByLabelText("Terminal reference")).toBeNull()
    // A changed amount would be lost on close, so closing asks first.
    await user.type(within(reopened).getByLabelText("Amount"), "0")
    await user.keyboard("{Escape}")
    expect(
      await screen.findByText("Discard unsaved changes?")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(within(reopened).getByLabelText("Amount")).toHaveValue("150.000")
    await user.clear(within(reopened).getByLabelText("Amount"))
    await user.type(within(reopened).getByLabelText("Amount"), "150.00")
    // Back to what is owed, closing needs no question.
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Take payment" })
      ).not.toBeInTheDocument()
    )

    await user.click(
      within(overdueColumn).getByRole("button", { name: /Show SI-3/ })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        view: "board",
        invoice: "si-3",
      })
    )
  })

  it("shows open drafts in the Drafts view with its own search", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?payment=overdue")
    await screen.findByRole("button", { name: "Show SI-3" })
    await user.click(screen.getByRole("tab", { name: "Drafts" }))
    // The payment filter stays for when the person returns to invoices.
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        payment: "overdue",
        view: "drafts",
      })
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
    // Drafts have no date or payment filter and no sort.
    expect(screen.queryByRole("button", { name: /^Filters/ })).toBeNull()
    expect(
      screen.queryByRole("button", { name: /^Display options/ })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: /Clear overdue filter/ })
    ).toBeNull()
    const requestsBefore = pageRequests.length
    await user.click(screen.getByRole("tab", { name: "Returns" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        payment: "overdue",
        view: "returns",
      })
    )
    expect(
      await screen.findByRole("button", { name: "Show SR-1" })
    ).toBeInTheDocument()
    expect(pageRequests.length).toBeGreaterThan(requestsBefore)
    expect(pageRequests.at(-1)).toMatchObject({
      scope: "sale_return",
      payment_state: null,
    })
  })

  it("shows no invoice rows under the Returns tab while its own rows load", async () => {
    let hold: Promise<void> | undefined
    stubRegister({ holdPage: () => hold })
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices")
    expect(
      await screen.findByRole("button", { name: "Show SI-4" })
    ).toBeInTheDocument()

    let release!: () => void
    hold = new Promise<void>((resolve) => {
      release = resolve
    })
    await user.click(screen.getByRole("tab", { name: "Returns" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ view: "returns" })
    )
    // Invoices are not kept, dimmed, under the Returns tab.
    expect(screen.queryByRole("button", { name: /^Show SI-/ })).toBeNull()
    release()
    expect(
      await screen.findByRole("button", { name: "Show SR-1" })
    ).toBeInTheDocument()
  })

  it("starts a return from the panel's More menu or a returnFor link and keeps the register behind it", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router, unmount } = renderInvoices("/invoices?q=SI")
    await user.click(await screen.findByRole("button", { name: "Show SI-4" }))
    const panel = await screen.findByRole("dialog", { name: "SI-4" })
    await user.click(
      within(panel).getByRole("button", { name: "More invoice actions" })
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
      screen.getByRole("textbox", { name: "Search invoices or customers" })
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
