import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  unrecordedLineIdentity,
  type AuthUser,
  type DocumentView,
} from "@/lib/types"
import { roleCapabilities } from "@/test/permission-fixtures"
import { DocumentPage } from "./document-page"

const OWNER = {
  id: "owner-1",
  username: "owner",
  role: "owner",
  capabilities: [],
} as unknown as AuthUser

const authMock = vi.hoisted(() => ({ user: null as AuthUser | null }))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({ user: authMock.user ?? OWNER }),
}))

afterEach(() => {
  authMock.user = null
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const payment: DocumentView = {
  id: "doc-1",
  doc_type: "supplier_payment",
  status: "posted",
  doc_number: "SPAY-1",
  period_id: "period-1",
  party_id: null,
  originating_document_id: null,
  linked_document_id: null,
  sales_work_item_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: "2026-10-08T08:00:00Z",
  journal_id: null,
  tax_status: "not_applicable",
  tax_applied: false,
  lines: [],
  journal_lines: [],
  settlements: [],
  original_on_account: "0.00",
}

const ACCOUNTS = [
  {
    id: "acc-cash",
    code: "1000",
    name: "Cash in till",
    nature: "asset",
    report_group: "current_assets",
    account_purpose: "cash",
    is_control: false,
    manual_posting_allowed: true,
    is_system: true,
    is_active: true,
  },
]

function renderDocument(shown: DocumentView = payment) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (url.endsWith("/api/documents/doc-1")) return json(shown)
      if (url.endsWith("/api/documents/doc-1/balances"))
        return json({ balances: [] })
      if (url.endsWith("/api/accounts")) return json(ACCOUNTS)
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
    history: createMemoryHistory({ initialEntries: ["/documents/doc-1"] }),
  })
  render(<RouterProvider router={router} />)
}

describe("DocumentPage reverse action", () => {
  it("is not offered for a payment generated from a deposit", async () => {
    const user = userEvent.setup()
    renderDocument({
      ...payment,
      doc_type: "customer_receipt",
      doc_number: "CDA-1",
      party_id: "party-1",
      source: "deposit_apply",
    })
    await screen.findByRole("heading", { name: "CDA-1" })
    await user.click(
      await screen.findByRole("button", { name: "More for CDA-1" })
    )
    await screen.findByRole("menuitem", { name: "Open customer" })
    expect(
      screen.getByRole("menuitem", { name: "Show on calendar" })
    ).toHaveAttribute("href", expect.stringContaining("date=2026-10-08"))
    expect(screen.queryByRole("menuitem", { name: "Undo" })).toBeNull()
  })

  it("is not offered on a return, which the server never cancels", async () => {
    const user = userEvent.setup()
    renderDocument({
      ...payment,
      doc_type: "sale_return",
      doc_number: "SR-2",
      party_id: "party-1",
      originating_document_id: "doc-0",
    })
    await screen.findByRole("heading", { level: 1, name: "SR-2" })
    await user.click(
      await screen.findByRole("button", { name: "More for SR-2" })
    )
    await screen.findByRole("menuitem", { name: "Copy link" })
    expect(screen.queryByRole("menuitem", { name: "Undo" })).toBeNull()
  })

  it("shows a cancelled record as Cancelled and does not offer Undo again", async () => {
    // A cancel keeps the record posted; the server's `reversed` flag marks it.
    const user = userEvent.setup()
    renderDocument({ ...payment, reversed: true })
    await screen.findByRole("heading", { name: "SPAY-1" })
    expect(screen.getByText("Cancelled")).toBeInTheDocument()
    await user.click(
      await screen.findByRole("button", { name: "More for SPAY-1" })
    )
    await screen.findByRole("menuitem", { name: "Copy link" })
    expect(screen.queryByRole("menuitem", { name: "Undo" })).toBeNull()
  })

  it("follows the per-person reverse permission: opens the Undo sheet with it and hides Undo without it", async () => {
    const user = userEvent.setup()
    authMock.user = {
      id: "acct-1",
      username: "acct",
      role: "accountant",
      capabilities: roleCapabilities("accountant"),
    }
    renderDocument()
    await screen.findByRole("heading", { name: "SPAY-1" })
    await user.click(
      await screen.findByRole("button", { name: "More for SPAY-1" })
    )
    await user.click(await screen.findByRole("menuitem", { name: "Undo" }))
    // One sheet: the date, the period and the one Undo button.
    const sheet = await screen.findByRole("dialog", { name: "Undo" })
    expect(sheet).toHaveTextContent("Cancels SPAY-1")
    expect(
      within(sheet).getByRole("button", { name: "Undo" })
    ).toBeInTheDocument()

    // Without the reverse permission, Undo is not offered.
    cleanup()
    authMock.user = {
      id: "acct-1",
      username: "acct",
      role: "accountant",
      capabilities: roleCapabilities("accountant", { document_reverse: false }),
    }
    renderDocument()
    await screen.findByRole("heading", { name: "SPAY-1" })
    await user.click(
      await screen.findByRole("button", { name: "More for SPAY-1" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Copy link" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Undo" })).toBeNull()
  })
})

describe("DocumentPage for a return", () => {
  it("opens the return on the record page with Back, its tabs and the customer link", async () => {
    const user = userEvent.setup()
    renderDocument({
      ...payment,
      doc_type: "sale_return",
      doc_number: "SR-1",
      party_id: "party-1",
      originating_document_id: "doc-0",
    })
    expect(
      await screen.findByRole("heading", { level: 1, name: "SR-1" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument()
    // A return without item lines opens on Activity, not an empty Items tab.
    expect(screen.getByRole("tab", { name: "Activity" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.queryByRole("tab", { name: /^Items/ })).toBeNull()
    await user.click(screen.getByRole("button", { name: "More for SR-1" }))
    expect(
      await screen.findByRole("menuitem", { name: "Open customer" })
    ).toHaveAttribute("href", expect.stringContaining("/customers"))
  })
})

describe("DocumentPage for a payment", () => {
  it("shows what was paid as the total and opens on Activity", async () => {
    renderDocument({
      ...payment,
      doc_type: "customer_receipt",
      doc_number: "CR-1",
      party_id: "party-1",
      settlements: [
        {
          id: "settlement-1",
          method: "cash",
          amount: "500.00",
          terminal_reference: null,
          cash_session_id: null,
        },
      ],
    })
    await screen.findByRole("heading", { level: 1, name: "CR-1" })
    const total = screen.getByText("Total").closest("div")
    expect(total).not.toBeNull()
    expect(total).toHaveTextContent("500.00")
    expect(screen.queryByRole("tab", { name: /^Items/ })).toBeNull()
    expect(screen.getByRole("tab", { name: "Activity" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  })
})

describe("DocumentPage for a purchase", () => {
  it("opens the purchase record page with its details, tabs and Undo", async () => {
    const user = userEvent.setup()
    authMock.user = {
      id: "acct-1",
      username: "acct",
      role: "accountant",
      capabilities: roleCapabilities("accountant"),
    }
    renderDocument({
      ...payment,
      doc_type: "supplier_purchase",
      doc_number: "PO-1",
    })
    expect(
      await screen.findByRole("heading", { level: 1, name: "PO-1" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Items" })).toBeInTheDocument()
    expect(screen.queryByRole("tab", { name: "Details" })).toBeNull()
    // The purchase sheet names its net total as a property and in the footer band.
    expect(screen.getAllByText("Net total").length).toBeGreaterThan(0)
    await user.click(
      screen.getByRole("button", { name: "More purchase actions" })
    )
    expect(
      screen.queryByRole("menuitem", { name: "Open purchase page" })
    ).toBeNull()
    await user.click(await screen.findByRole("menuitem", { name: "Undo" }))
    const sheet = await screen.findByRole("dialog", { name: "Undo" })
    expect(sheet).toHaveTextContent("Cancels PO-1")
  })
})

describe("DocumentPage inner tables", () => {
  it("lists the item lines and the accounting entries as tables", async () => {
    const user = userEvent.setup()
    renderDocument({
      ...payment,
      // Purchases open on their own page; a return keeps this one.
      doc_type: "sale_return",
      doc_number: "SR-2",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "variant-1",
          device_id: null,
          service_id: null,
          quantity: "2",
          unit_price: "10.00",
          unit_cost: "6.00",
          line_amount: "20.00",
          memo: "",
          identity: {
            ...unrecordedLineIdentity,
            recorded_at_posting: true,
            product_name: "USB-C cable",
            variant_name: "1 m",
            sku: "CABLE-1",
            base_unit_symbol: "pc",
          },
        },
      ],
      journal_lines: [
        {
          line_no: 1,
          account_id: "1200",
          debit: "20.00",
          credit: "0.00",
          party_id: null,
          memo: "inventory",
        },
      ],
    })
    await screen.findByRole("heading", { level: 1, name: "SR-2" })

    // The return's printed snapshot has its own Items table; the lines
    // list is the database table (a grid of rows, not a <table>).
    const [items] = (
      await screen.findAllByRole("table", { name: "Items" })
    ).filter((table) => table.tagName !== "TABLE")
    const [line] = within(items).getAllByRole("row").slice(1)
    expect(
      within(line).getByRole("rowheader", { name: /USB-C cable 1 m/ })
    ).toBeInTheDocument()
    expect(within(line).getByText("Item code CABLE-1")).toBeInTheDocument()
    expect(within(line).getByText("2 pc")).toHaveAttribute("dir", "ltr")
    expect(within(line).getByText("QAR 10.00")).toBeInTheDocument()
    expect(within(line).getByText("QAR 6.00")).toBeInTheDocument()
    expect(within(line).getByText("QAR 20.00")).toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Accounting" }))
    const entries = await screen.findByRole("table", {
      name: "Accounting entries",
    })
    const [entry] = within(entries).getAllByRole("row").slice(1)
    expect(
      within(entry).getByRole("rowheader", { name: /1200/ })
    ).toBeInTheDocument()
    expect(within(entry).getByText("QAR 20.00")).toBeInTheDocument()
    expect(within(entry).getByText("QAR 0.00")).toBeInTheDocument()
  })
})

describe("DocumentPage accounting entries", () => {
  it("names each account from the chart of accounts instead of its id", async () => {
    const user = userEvent.setup()
    renderDocument({
      ...payment,
      journal_lines: [
        {
          line_no: 1,
          account_id: "acc-cash",
          debit: "0.00",
          credit: "50.00",
          memo: "",
          party_id: null,
        },
      ],
    })
    await screen.findByRole("heading", { level: 1, name: "SPAY-1" })
    await user.click(screen.getByRole("tab", { name: "Accounting" }))
    expect(
      (await screen.findAllByText("1000 Cash in till")).length
    ).toBeGreaterThan(0)
    expect(screen.queryByText("acc-cash")).toBeNull()
  })
})
