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
      "Actions",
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

  it("shows an invoice in the side panel from its number or its row and closes back to the list", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?q=SI")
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
      within(panel).getByRole("button", { name: "Copy link" })
    ).toBeInTheDocument()
    expect(
      within(panel).getByRole("link", { name: "Open SI-4 full page" })
    ).toHaveAttribute("href", "/documents/si-4")
    expect(
      within(panel).getByRole("link", { name: "Open invoice" })
    ).toHaveAttribute("href", "/documents/si-4")
    expect(
      within(panel).getByRole("button", { name: "Actions for SI-4" })
    ).toBeInTheDocument()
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
  })

  it("opens the side panel from an invoice link before the list loads", async () => {
    stubRegister()
    renderInvoices("/invoices?invoice=si-3")
    const panel = await screen.findByRole("dialog", { name: "SI-3" })
    // The Actions menu comes from the document when no row was handed over.
    expect(
      await within(panel).findByRole("button", { name: "Actions for SI-3" })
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

  it("shows server totals on Overview; a card opens the List filtered to it", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?view=overview")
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
  })

  it("maps the date filter to the summary range and notes that search does not narrow totals", async () => {
    const { summaryRequests } = stubRegister()
    const user = userEvent.setup()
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
    expect(
      await screen.findByRole("button", { name: "Show SI-050" })
    ).toBeVisible()
    expect(screen.getAllByRole("button", { name: /^Show SI-/ })).toHaveLength(
      50
    )
    await user.click(screen.getByRole("button", { name: "Load more invoices" }))
    expect(
      await screen.findByRole("button", { name: "Show SI-055" })
    ).toBeVisible()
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
      await screen.findByRole("button", { name: "Show SI-2" })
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
    expect(
      await screen.findByRole("button", { name: "Show SI-050" })
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Show SI-051" })).toBeNull()
    expect(screen.getAllByRole("button", { name: /^Show SI-/ })).toHaveLength(
      50
    )
    await userEvent.click(
      screen.getByRole("button", { name: "Load more invoices" })
    )
    expect(
      await screen.findByRole("button", { name: "Show SI-055" })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Load more invoices" })
    ).not.toBeInTheDocument()
  })

  it("sorts from the View menu and hides columns there", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices()
    await screen.findByRole("button", { name: "Show SI-4" })
    await user.click(
      screen.getByRole("button", {
        name: "Display options. Sorted by Date, newest first",
      })
    )
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Amount" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ sort: "total_asc" })
    )
    await waitFor(() => expect(pageRequests.at(-1)?.sort).toBe("total_asc"))
    // Sort choices keep the menu open, so the columns are one more click.
    expect(
      screen.getByRole("button", {
        name: "Display options. Sorted by Amount, smallest first",
      })
    ).toBeInTheDocument()
    await user.click(
      await screen.findByRole("menuitemcheckbox", { name: "Due" })
    )
    await waitFor(() =>
      expect(
        within(screen.getByRole("table", { name: "Invoices" }))
          .getAllByRole("columnheader")
          .map((cell) => cell.textContent)
      ).not.toContain("Due")
    )
  })

  it("sorts by a clicked column heading and flips it on the next click", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices()
    await screen.findByRole("button", { name: "Show SI-4" })
    const table = () => screen.getByRole("table", { name: "Invoices" })
    const heading = (name: string) =>
      within(table()).getByRole("columnheader", { name: new RegExp(name) })
    expect(heading("Date")).toHaveAttribute("aria-sort", "descending")
    expect(heading("Customer")).toHaveAttribute("aria-sort", "none")

    await user.click(
      within(table()).getByRole("button", { name: "Sort by Customer" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ sort: "customer_asc" })
    )
    await waitFor(() => expect(pageRequests.at(-1)?.sort).toBe("customer_asc"))
    expect(heading("Customer")).toHaveAttribute("aria-sort", "ascending")

    await user.click(
      within(table()).getByRole("button", { name: "Sort by Customer" })
    )
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ sort: "customer_desc" })
    )
    expect(heading("Customer")).toHaveAttribute("aria-sort", "descending")

    // Back to the default order clears the URL.
    await user.click(
      within(table()).getByRole("button", { name: "Sort by Date" })
    )
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    // Status has no server order, so its heading stays a label.
    expect(
      within(table()).queryByRole("button", { name: "Sort by Status" })
    ).toBeNull()
  })

  it("keeps the current rows on screen while a new order loads", async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    stubRegister({
      holdPage: (sort) => (sort === "customer_asc" ? held : undefined),
    })
    const user = userEvent.setup()
    const { router } = renderInvoices()
    await screen.findByRole("button", { name: "Show SI-4" })
    await user.click(screen.getByRole("button", { name: "Sort by Customer" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ sort: "customer_asc" })
    )
    // The server has not answered: the old rows stay, no loading state.
    expect(screen.getByRole("table", { name: "Invoices" })).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: /^Show SI-/ })).toHaveLength(4)
    expect(
      screen.queryByRole("button", { name: "Load more invoices" })
    ).toBeNull()
    release()
    await waitFor(() =>
      expect(
        within(screen.getByRole("table", { name: "Invoices" })).getByRole(
          "columnheader",
          { name: /Customer/ }
        )
      ).toHaveAttribute("aria-sort", "ascending")
    )
    expect(screen.getAllByRole("button", { name: /^Show SI-/ })).toHaveLength(4)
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
    expect(headers).toEqual([
      "Return",
      "Customer",
      "Date",
      "Status",
      "Total",
      "Actions",
    ])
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
    const views = screen.getByRole("tablist", { name: "Invoice views" })
    expect(
      within(views)
        .getAllByRole("tab")
        .map((tab) => tab.getAttribute("aria-label"))
    ).toEqual(["List", "Board", "Cards", "Overview", "Drafts", "Returns"])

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
    expect(
      await screen.findByRole("button", { name: "Open Board" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Remove Board tab" }))
    expect(screen.queryByRole("tab", { name: "Board" })).toBeNull()
    expect(
      await screen.findByRole("button", { name: "Add Board view" })
    ).toBeInTheDocument()
    first.unmount()

    // The tab set stays in this browser.
    renderInvoices()
    await screen.findByRole("button", { name: "Show SI-4" })
    expect(
      within(screen.getByRole("tablist", { name: "Invoice views" }))
        .getAllByRole("tab")
        .map((tab) => tab.getAttribute("aria-label"))
    ).toEqual(["List", "Cards", "Overview", "Grouped", "Drafts", "Returns"])
  })

  it("removes a tab from its hover mark or the Delete key without opening it", async () => {
    stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?view=board")
    await screen.findByRole("region", { name: "Invoice board" })
    const views = screen.getByRole("tablist", { name: "Invoice views" })
    const tabNames = () =>
      within(views)
        .getAllByRole("tab")
        .map((tab) => tab.getAttribute("aria-label"))

    // The hover mark removes Cards and leaves Board open.
    const cards = within(views).getByRole("tab", { name: "Cards" })
    const mark = cards.querySelector<HTMLElement>(
      '[data-slot="tabs-trigger-remove"]'
    )
    expect(mark).not.toBeNull()
    await user.click(mark!)
    expect(tabNames()).toEqual([
      "List",
      "Board",
      "Overview",
      "Drafts",
      "Returns",
    ])
    expect(router.state.location.search).toEqual({ view: "board" })

    // Delete on the open tab removes it, opens its neighbour and keeps focus.
    const board = within(views).getByRole("tab", { name: "Board" })
    expect(board).toHaveAttribute("aria-keyshortcuts", "Delete")
    board.focus()
    await user.keyboard("{Delete}")
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ view: "overview" })
    )
    expect(tabNames()).toEqual(["List", "Overview", "Drafts", "Returns"])
    await waitFor(() =>
      expect(within(views).getByRole("tab", { name: "Overview" })).toHaveFocus()
    )
  })

  it("shows a board column per payment state, each loading its own invoices", async () => {
    const { pageRequests } = stubRegister()
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices?view=board")
    const board = await screen.findByRole("region", { name: "Invoice board" })
    const overdueColumn = within(board).getByRole("region", {
      name: "Overdue invoices",
    })
    expect(
      await within(overdueColumn).findByRole("button", { name: /Show SI-3/ })
    ).toBeInTheDocument()
    expect(overdueColumn.querySelector("svg")).toHaveClass(
      "text-warning-foreground"
    )
    const paidColumn = within(board).getByRole("region", {
      name: "Paid invoices",
    })
    expect(
      await within(paidColumn).findByRole("button", { name: /Show SI-2/ })
    ).toBeInTheDocument()
    expect(
      within(paidColumn).queryByRole("button", { name: /SI-3/ })
    ).toBeNull()
    expect(
      pageRequests
        .map((request) => request.payment_state)
        .filter(Boolean)
        .sort((left, right) => String(left).localeCompare(String(right)))
    ).toEqual(["open", "overdue", "paid"])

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

  it("records a payment when an owed card is dragged to Paid and refuses Overdue", async () => {
    const { receipts } = stubRegister()
    const user = userEvent.setup()
    renderInvoices("/invoices?view=board")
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
    const card = (
      await within(openColumn).findByRole("button", { name: /Show SI-4/ })
    ).closest("li") as HTMLElement
    expect(card).toHaveAttribute("draggable", "true")
    // A paid card does not drag: a payment is never undone by moving it.
    const paidCard = (
      await within(paidColumn).findByRole("button", { name: /Show SI-2/ })
    ).closest("li") as HTMLElement
    expect(paidCard).not.toHaveAttribute("draggable")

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
    const dialog = await screen.findByRole("dialog", {
      name: "Record payment",
    })
    expect(within(dialog).getByText(/QAR\s*150\.00/)).toBeInTheDocument()
    expect(dialog).toHaveAccessibleDescription(
      "Records the full amount still owed, dated today. For a part payment or an earlier date, use Cash & payments."
    )
    await user.click(within(dialog).getByRole("button", { name: "Card" }))
    await user.click(
      within(dialog).getByRole("button", { name: "Record payment" })
    )
    expect(
      await within(dialog).findByText("Enter the card terminal reference.")
    ).toBeInTheDocument()
    expect(receipts).toEqual([])
    await user.type(
      within(dialog).getByRole("textbox", { name: "Terminal reference" }),
      "APP-991"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Record payment" })
    )
    await waitFor(() => expect(receipts).toHaveLength(1))
    expect(receipts[0]).toEqual({
      period_id: "per1",
      party_id: "cust1",
      settlements: [
        {
          method: "card_terminal",
          amount: "150.00",
          terminal_reference: "APP-991",
        },
      ],
      allocations: [{ document_id: "si-4", amount: "150.00" }],
      idempotency_key: expect.stringMatching(/^board-payment-/),
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(toasts.success).toHaveBeenCalledWith(
      "Payment recorded. SI-4 is paid."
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

  it("separates an empty register from a search with no matches", async () => {
    stubRegister({ sales: [] })
    const user = userEvent.setup()
    const { router } = renderInvoices()
    const firstRun = await screen.findByRole("heading", {
      name: "No invoices yet",
    })
    expect(firstRun.closest("[data-slot=empty]")).toHaveAttribute(
      "data-kind",
      "nothing-yet"
    )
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
    const noMatch = await screen.findByRole("heading", {
      name: "No matching invoices",
    })
    expect(noMatch.closest("[data-slot=empty]")).toHaveAttribute(
      "data-kind",
      "no-results"
    )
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
    await screen.findByRole("button", { name: "Show SI-4" })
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
    await screen.findByRole("button", { name: "Show SI-1" })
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
