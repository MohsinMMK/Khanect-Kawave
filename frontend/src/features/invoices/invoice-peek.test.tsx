import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactElement } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { DRAWER_ONLY_LAYOUT } from "@/components/record-sheet-model"
import type { RenderDocument } from "@/lib/render-document"
import type { AuthUser, DocumentSummary, DocumentView } from "@/lib/types"
import { InvoicePeek } from "./invoice-peek"

const authMock = vi.hoisted(() => ({ user: null as AuthUser | null }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: toasts }))
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: authMock.user, isLoading: false, isError: false }),
  useOptionalAuthUser: () => authMock.user,
}))

afterEach(() => {
  vi.unstubAllGlobals()
  toasts.success.mockReset()
  toasts.error.mockReset()
})

const owner: AuthUser = { id: "u-owner", username: "owner", role: "owner" }
const accountant: AuthUser = {
  id: "u-acc",
  username: "accountant",
  role: "accountant",
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function apiError(status: number, code: string, message: string) {
  return json({ error: { code, message, details: null } }, status)
}

const render1: RenderDocument = {
  contract_version: 1,
  document_id: "sale-1",
  document_type: "sale",
  document_number: "SI-1",
  snapshot_version: 3,
  identity_provenance: "recorded_at_issue",
  issuer: { name: "Shop", address: null, phone: null, email: null },
  party_id: "cust-1",
  customer: { name: "Maya Stores", address: null, phone: null, email: null },
  currency: "QAR",
  issued_at: "2026-10-08T09:00:00Z",
  tax_status: "not_configured",
  tax_applied: false,
  lines: [],
  amounts: {
    subtotal: "150.00",
    discount: "0.00",
    tax: "0.00",
    total: "150.00",
  },
  original_on_account: "150.00",
  terms: {
    payment_terms_days: 30,
    due_on: "2026-11-07",
    provenance: "captured_at_posting",
  },
  presentation: { customer_reference: null, customer_notes: "Thank you" },
  transaction_date: "2026-10-08",
  references: { originating_document_id: null, linked_document_id: null },
}

const invoice: DocumentView = {
  id: "sale-1",
  doc_type: "sale",
  status: "posted",
  doc_number: "SI-1",
  period_id: "p1",
  party_id: "cust-1",
  originating_document_id: null,
  linked_document_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: "2026-10-08T09:00:00Z",
  journal_id: "j1",
  tax_status: "not_configured",
  tax_applied: false,
  lines: [],
  journal_lines: [],
  settlements: [],
  original_on_account: "150.00",
  render_document: render1,
  render_document_sha256: "a".repeat(64),
}

function row(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id: "sale-1",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-1",
    party_id: "cust-1",
    party_name: "Maya Stores",
    party_name_provenance: "recorded_at_issue",
    originating_document_id: null,
    total: "150.00",
    item_count: 1,
    posted_at: "2026-10-08T09:00:00Z",
    transaction_date: "2026-10-08",
    transaction_date_source: "recorded",
    transaction_sequence: 1,
    search_text: "",
    outstanding_amount: "150.00",
    due_on: "2026-11-07",
    payment_state: "unpaid",
    reversed: false,
    has_returns: false,
    ...overrides,
  }
}

const OPEN_WINDOW = {
  invoice_date: "2026-10-08",
  earliest: "2026-10-05",
  latest: "2026-10-12",
  refusal: null,
}

function stubApi(
  correction: (body: Record<string, unknown>) => Response = () => json(invoice),
  dateWindow: Record<string, unknown> = OPEN_WINDOW,
  current: () => DocumentView = () => invoice
) {
  const corrections: Record<string, unknown>[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith("/api/documents/sale-1/corrections/date-window"))
        return json(dateWindow)
      if (url.endsWith("/api/documents/sale-1/corrections")) {
        const body = JSON.parse(init?.body as string) as Record<string, unknown>
        corrections.push(body)
        return correction(body)
      }
      if (url.endsWith("/api/documents/sale-1")) return json(current())
      if (url.endsWith("/api/parties"))
        return json([
          { id: "cust-1", name: "Maya Stores", party_type: "customer" },
          { id: "cust-2", name: "Omar Trading", party_type: "customer" },
        ])
      return json([])
    })
  )
  return corrections
}

function showPanel(user: AuthUser, panelRow: DocumentSummary = row()) {
  mountPanel(user, () => (
    <InvoicePeek
      documentId="sale-1"
      row={panelRow}
      sheetLayout={DRAWER_ONLY_LAYOUT}
      onStartReturn={() => {}}
      onClose={() => {}}
    />
  ))
}

function mountPanel(user: AuthUser, Page: () => ReactElement) {
  authMock.user = user
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const page = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: Page,
  })
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
}

async function panel() {
  return screen.findByRole("complementary", { name: "SI-1, invoice page" })
}

describe("InvoicePeek owner edit", () => {
  it("lets only the owner edit an untouched posted invoice, and keeps a till-paid customer", async () => {
    stubApi()
    showPanel(accountant)
    const asAccountant = await panel()
    await within(asAccountant).findByText("Thank you")
    expect(
      within(asAccountant).queryByRole("textbox", { name: "Reference" })
    ).not.toBeInTheDocument()
    expect(
      within(asAccountant).queryByRole("button", { name: "Invoice date" })
    ).not.toBeInTheDocument()
    cleanup()

    // A later payment closing the fields: invoice-correction-model.test.ts.

    const paid: DocumentView = {
      ...invoice,
      settlements: [
        {
          id: "settle-1",
          method: "cash",
          amount: "150.00",
          terminal_reference: null,
          cash_session_id: "till-1",
        },
      ],
      original_on_account: "0.00",
    }
    stubApi(undefined, OPEN_WINDOW, () => paid)
    showPanel(owner, row({ outstanding_amount: "0.00", payment_state: "paid" }))
    const shown = await panel()
    expect(
      await within(shown).findByText(
        "Paid when sold, so the customer cannot change."
      )
    ).toBeInTheDocument()
    expect(
      within(shown).queryByRole("combobox", { name: "Customer" })
    ).not.toBeInTheDocument()
    expect(
      within(shown).getByRole("button", { name: "Invoice date" })
    ).toBeInTheDocument()
  })

  it("opens the owner's fields and saves the edit with a reason and password", async () => {
    // The saved copy names another customer; the register row is older.
    const moved: DocumentView = {
      ...invoice,
      party_id: "cust-2",
      render_document: {
        ...render1,
        snapshot_version: 4,
        party_id: "cust-2",
        customer: {
          name: "Omar Trading",
          address: null,
          phone: null,
          email: null,
        },
      },
      render_document_sha256: "b".repeat(64),
    }
    let saved = false
    const corrections = stubApi(
      () => {
        saved = true
        return json(moved)
      },
      OPEN_WINDOW,
      () => (saved ? moved : invoice)
    )
    const user = userEvent.setup()
    showPanel(owner)
    const shown = await panel()
    expect(
      await within(shown).findByRole("combobox", { name: "Customer" })
    ).toBeInTheDocument()
    for (const name of ["Invoice date", "Due date"])
      expect(within(shown).getByRole("button", { name })).toBeInTheDocument()
    const reference = within(shown).getByRole("textbox", { name: "Reference" })
    // Open fields alone bring no Save changes; a change does.
    expect(
      within(shown).queryByRole("button", { name: "Save changes" })
    ).not.toBeInTheDocument()
    await user.type(reference, "PO-7781")
    const notes = within(shown).getByRole("textbox", { name: "Notes" })
    await user.clear(notes)
    await user.type(notes, "Paid by transfer")
    await user.click(
      within(shown).getByRole("button", { name: "Save changes" })
    )

    const dialog = await screen.findByRole("dialog", {
      name: "Save changes to SI-1?",
    })
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    )
    expect(
      await within(dialog).findByText("Say why the invoice is changing.")
    ).toBeInTheDocument()
    expect(corrections).toHaveLength(0)

    await user.type(
      within(dialog).getByRole("textbox", { name: "Reason" }),
      "Customer sent their PO"
    )
    await user.type(
      within(dialog).getByLabelText("Your current password"),
      "owner-pass"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    )
    await waitFor(() => expect(corrections).toHaveLength(1))
    expect(corrections[0]).toEqual({
      idempotency_key: expect.stringMatching(/^invoice-correction-\w+$/),
      expected_snapshot_version: 3,
      party_id: "cust-1",
      invoice_date: "2026-10-08",
      due_on: "2026-11-07",
      customer_reference: "PO-7781",
      customer_notes: "Paid by transfer",
      reason: "Customer sent their PO",
      current_password: "owner-pass",
    })
    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith(
        "SI-1 updated. The change is recorded."
      )
    )
    // The panel leaves edit mode once the new copy is sealed, and shows it.
    await waitFor(() =>
      expect(
        within(shown).queryByRole("button", { name: "Save changes" })
      ).not.toBeInTheDocument()
    )
  })

  it("moves the invoice date inside its window and the due date with it", async () => {
    const corrections = stubApi()
    const user = userEvent.setup()
    showPanel(owner)
    const shown = await panel()
    const invoiceDate = await within(shown).findByRole("button", {
      name: "Invoice date",
    })
    await waitFor(() => expect(invoiceDate).toBeEnabled())
    await user.click(invoiceDate)
    const calendar = await screen.findByRole("grid", {}, { timeout: 5000 })
    expect(
      within(calendar).getByRole("button", { name: /October 4(th)?, 2026/ })
    ).toBeDisabled()
    expect(
      within(calendar).getByRole("button", { name: /October 13(th)?, 2026/ })
    ).toBeDisabled()
    await user.click(
      within(calendar).getByRole("button", { name: /October 6(th)?, 2026/ })
    )
    expect(
      await within(shown).findByText(
        "From 5 Oct 2026 to 12 Oct 2026. The due date moves with it."
      )
    ).toBeInTheDocument()
    // The 30-day terms hold: the due date moves back two days too.
    expect(
      within(shown).getByRole("button", { name: "Due date" })
    ).toHaveTextContent("Nov 05, 2026")

    await user.click(
      within(shown).getByRole("button", { name: "Save changes" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Save changes to SI-1?",
    })
    expect(
      within(dialog).getByText(/its records move to the new date/)
    ).toBeInTheDocument()
    await user.type(
      within(dialog).getByRole("textbox", { name: "Reason" }),
      "Issued the day before"
    )
    await user.type(
      within(dialog).getByLabelText("Your current password"),
      "owner-pass"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    )
    await waitFor(() => expect(corrections).toHaveLength(1))
    expect(corrections[0]).toMatchObject({
      invoice_date: "2026-10-06",
      due_on: "2026-11-05",
    })
    cleanup()

    stubApi(undefined, {
      ...OPEN_WINDOW,
      earliest: null,
      latest: null,
      refusal: "This invoice has a card payment, so its date cannot change.",
    })
    showPanel(owner)
    const refused = await panel()
    expect(
      await within(refused).findByText(
        "This invoice has a card payment, so its date cannot change."
      )
    ).toBeInTheDocument()
    expect(
      within(refused).queryByRole("button", { name: "Invoice date" })
    ).not.toBeInTheDocument()
  })

  it("keeps the dialog open on a wrong password and explains a stale copy", async () => {
    const replies = [
      apiError(401, "unauthorized", "Wrong password"),
      apiError(409, "version_conflict", "stale"),
    ]
    const corrections = stubApi(() => replies.shift() ?? json(invoice))
    const user = userEvent.setup()
    showPanel(owner)
    const shown = await panel()
    await user.type(
      await within(shown).findByRole("textbox", { name: "Reference" }),
      "PO-1"
    )
    await user.click(
      within(shown).getByRole("button", { name: "Save changes" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Save changes to SI-1?",
    })
    await user.type(
      within(dialog).getByRole("textbox", { name: "Reason" }),
      "Typo"
    )
    const password = within(dialog).getByLabelText("Your current password")
    await user.type(password, "wrong")
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    )
    await waitFor(() => expect(corrections).toHaveLength(1))
    await waitFor(() =>
      expect(password).toHaveAttribute("aria-invalid", "true")
    )
    expect(password).toHaveValue("")

    await user.type(password, "owner-pass")
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    )
    expect(
      await within(dialog).findByText(
        /This invoice changed while you were editing/
      )
    ).toBeInTheDocument()
    expect(toasts.success).not.toHaveBeenCalled()
    // The retry of the same facts kept its key; the stale copy drops it.
    expect(corrections).toHaveLength(2)
    expect(corrections[1].idempotency_key).toBe(corrections[0].idempotency_key)
    await user.type(password, "owner-pass")
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    )
    await waitFor(() => expect(corrections).toHaveLength(3))
    expect(corrections[2].idempotency_key).not.toBe(
      corrections[0].idempotency_key
    )
  })
})

describe("InvoicePeek customer and print", () => {
  it("shows the printed customer details and prints only an invoice", async () => {
    const withContact: DocumentView = {
      ...invoice,
      render_document: {
        ...render1,
        customer: {
          entity_type: "company",
          name: "Maya Stores",
          legal_name: "Maya Stores W.L.L.",
          contact_name: "Maya Haddad",
          address: "Shop 4, Salwa Road\nDoha",
          phone: "+974 5555 1234",
          email: "accounts@maya.qa",
        },
      },
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.endsWith("/api/documents/sale-1")) return json(withContact)
        if (url.endsWith("/api/settings"))
          return json({ shop_name: "Kawave shop" })
        return json([])
      })
    )
    showPanel(accountant)
    const shown = await panel()
    expect(
      await within(shown).findByText("Maya Stores W.L.L.")
    ).toBeInTheDocument()
    expect(within(shown).getByText("Contact person")).toBeInTheDocument()
    expect(within(shown).getByText("Maya Haddad")).toBeInTheDocument()
    expect(within(shown).getByText(/Shop 4, Salwa Road/)).toBeInTheDocument()
    expect(within(shown).getByText("+974 5555 1234")).toHaveAttribute(
      "dir",
      "ltr"
    )
    expect(within(shown).getByText("accounts@maya.qa")).toBeInTheDocument()
    expect(
      within(shown).getByRole("button", { name: "Take payment for SI-1" })
    ).toBeInTheDocument()
    expect(
      within(shown).getByRole("button", { name: "More for SI-1" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("button", { name: "Print / PDF" })
    ).toBeInTheDocument()
    cleanup()

    // A return prints from its own page, never as an invoice.
    const saleReturn: DocumentView = { ...invoice, doc_type: "sale_return" }
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input)
      if (url.endsWith("/api/documents/sale-1")) return json(saleReturn)
      if (url.endsWith("/api/settings"))
        return json({ shop_name: "Kawave shop" })
      return json([])
    })
    vi.stubGlobal("fetch", fetchMock)
    showPanel(accountant, row({ doc_type: "sale_return" }))
    const returned = await screen.findByRole("complementary", {
      name: "SI-1, return page",
    })
    await within(returned).findByText("Thank you")
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith("/api/settings")
        )
      ).toBe(true)
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Print / PDF" })
      ).not.toBeInTheDocument()
    )
  })
})

describe("InvoicePeek email delivery off", () => {
  function stubInvoice() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.endsWith("/api/documents/sale-1")) return json(invoice)
        if (url.endsWith("/api/settings"))
          return json({ shop_name: "Kawave shop" })
        return json([])
      })
    )
  }

  it("shows Email, Remind and WhatsApp while delivery is on, and Share link without Email or Remind while it is off", async () => {
    stubInvoice()
    showPanel({ ...owner, document_delivery_enabled: true })
    let shown = await panel()
    expect(
      await within(shown).findByRole("button", { name: "Email invoice" })
    ).toBeInTheDocument()
    expect(
      within(shown).getByRole("button", { name: "Send reminder" })
    ).toBeInTheDocument()
    // WhatsApp sits within the first four chips, before Share link.
    expect(
      within(shown).getByRole("button", { name: "Send on WhatsApp" })
    ).toBeInTheDocument()
    cleanup()

    stubInvoice()
    showPanel({ ...owner, document_delivery_enabled: false })
    shown = await panel()
    expect(
      await within(shown).findByRole("button", { name: "Share link" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("button", { name: "Print / PDF" })
    ).toBeInTheDocument()
    expect(
      within(shown).queryByRole("button", { name: "Email invoice" })
    ).toBeNull()
    expect(
      within(shown).queryByRole("button", { name: "Send reminder" })
    ).toBeNull()
  })
})
