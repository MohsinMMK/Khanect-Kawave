import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState, type ReactElement } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { RenderDocument } from "@/lib/render-document"
import type { AuthUser, DocumentSummary, DocumentView } from "@/lib/types"
import { InvoiceSidePanel } from "./invoice-side-panel"

const authMock = vi.hoisted(() => ({ user: null as AuthUser | null }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast: toasts }))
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
    <InvoiceSidePanel
      documentId="sale-1"
      row={panelRow}
      actionsFor={() => []}
      onClose={() => {}}
    />
  ))
}

const reopenedRow = row()

/** The panel as the register drives it: closing clears the id. */
function ReopenablePanel() {
  const [documentId, setDocumentId] = useState<string | undefined>("sale-1")
  return (
    <>
      <button type="button" onClick={() => setDocumentId("sale-1")}>
        Reopen
      </button>
      <InvoiceSidePanel
        documentId={documentId}
        row={reopenedRow}
        actionsFor={() => []}
        onClose={() => setDocumentId(undefined)}
      />
    </>
  )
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
  return screen.findByRole("dialog", { name: "SI-1" })
}

describe("InvoiceSidePanel owner edit", () => {
  it("lets only the owner edit an untouched posted invoice", async () => {
    stubApi()
    showPanel(accountant)
    const asAccountant = await panel()
    await within(asAccountant).findByText("Thank you")
    expect(
      within(asAccountant).queryByRole("button", { name: /^Edit/ })
    ).not.toBeInTheDocument()
  })

  it("hides the edit once a payment is recorded", async () => {
    stubApi()
    showPanel(
      owner,
      row({ outstanding_amount: "50.00", payment_state: "partially_paid" })
    )
    const shown = await panel()
    await within(shown).findByText("Thank you")
    expect(
      within(shown).queryByRole("button", { name: /^Edit/ })
    ).not.toBeInTheDocument()
  })

  it("keeps the customer of a sale paid when sold and says why", async () => {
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
      within(shown).queryByRole("button", { name: "Edit customer" })
    ).not.toBeInTheDocument()
    expect(
      within(shown).getByRole("button", { name: "Edit invoice date" })
    ).toBeInTheDocument()
  })

  it("edits the reference and notes in place and saves them with a reason and password", async () => {
    const corrections = stubApi()
    const user = userEvent.setup()
    showPanel(owner)
    const shown = await panel()
    for (const name of [
      "Edit customer",
      "Edit invoice date",
      "Edit due date",
      "Edit customer reference",
      "Edit notes",
    ])
      expect(
        await within(shown).findByRole("button", { name })
      ).toBeInTheDocument()

    await user.click(
      within(shown).getByRole("button", { name: "Edit customer reference" })
    )
    const save = within(shown).getByRole("button", { name: "Save changes" })
    expect(save).toBeDisabled()
    await user.type(
      within(shown).getByRole("textbox", { name: "Customer reference" }),
      "PO-7781"
    )
    await user.click(within(shown).getByRole("button", { name: "Edit notes" }))
    const notes = within(shown).getByRole("textbox", { name: "Notes" })
    await user.clear(notes)
    await user.type(notes, "Paid by transfer")
    expect(save).toBeEnabled()
    await user.click(save)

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
    // The panel leaves edit mode once the new copy is sealed.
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
    await user.click(
      await within(shown).findByRole("button", { name: "Edit invoice date" })
    )
    expect(
      await within(shown).findByText(
        "From 5 Oct 2026 to 12 Oct 2026. The due date moves with it."
      )
    ).toBeInTheDocument()
    await user.click(
      within(shown).getByRole("button", { name: "Invoice date" })
    )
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
    // The 30-day terms hold: the due date moves back two days too.
    expect(
      await within(shown).findByRole("button", { name: "Edit due date" })
    ).toHaveTextContent("5 Nov 2026")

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
  })

  it("shows why the invoice date cannot move", async () => {
    stubApi(undefined, {
      ...OPEN_WINDOW,
      earliest: null,
      latest: null,
      refusal: "This invoice has a card payment, so its date cannot change.",
    })
    const user = userEvent.setup()
    showPanel(owner)
    const shown = await panel()
    await user.click(
      await within(shown).findByRole("button", { name: "Edit invoice date" })
    )
    expect(
      await within(shown).findByText(
        "This invoice has a card payment, so its date cannot change."
      )
    ).toBeInTheDocument()
    expect(
      within(shown).queryByRole("button", { name: "Invoice date" })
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
    await user.click(
      await within(shown).findByRole("button", {
        name: "Edit customer reference",
      })
    )
    await user.type(
      within(shown).getByRole("textbox", { name: "Customer reference" }),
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
  })
})

describe("InvoiceSidePanel after closing or saving", () => {
  it("drops an unsaved edit when the panel closes and opens again", async () => {
    stubApi()
    const user = userEvent.setup()
    mountPanel(owner, ReopenablePanel)
    const shown = await panel()
    await user.click(
      await within(shown).findByRole("button", {
        name: "Edit customer reference",
      })
    )
    await user.type(
      within(shown).getByRole("textbox", { name: "Customer reference" }),
      "PO-1"
    )
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "SI-1" })
      ).not.toBeInTheDocument()
    )

    await user.click(screen.getByRole("button", { name: "Reopen" }))
    const again = await panel()
    expect(
      await within(again).findByRole("button", {
        name: "Edit customer reference",
      })
    ).toBeInTheDocument()
    expect(
      within(again).queryByRole("textbox", { name: "Customer reference" })
    ).not.toBeInTheDocument()
    expect(
      within(again).queryByRole("button", { name: "Save changes" })
    ).not.toBeInTheDocument()
  })

  it("shows the saved customer although the register row is older", async () => {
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
    // The row still names Maya Stores, as a register that has not refreshed.
    showPanel(owner, row())
    const shown = await panel()
    expect(shown).toHaveAccessibleDescription("Maya Stores")
    await user.click(
      await within(shown).findByRole("button", {
        name: "Edit customer reference",
      })
    )
    await user.type(
      within(shown).getByRole("textbox", { name: "Customer reference" }),
      "PO-9"
    )
    await user.click(
      within(shown).getByRole("button", { name: "Save changes" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Save changes to SI-1?",
    })
    await user.type(
      within(dialog).getByRole("textbox", { name: "Reason" }),
      "Billed to the parent company"
    )
    await user.type(
      within(dialog).getByLabelText("Your current password"),
      "owner-pass"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    )
    await waitFor(() => expect(corrections).toHaveLength(1))
    await waitFor(() =>
      expect(shown).toHaveAccessibleDescription("Omar Trading")
    )
    expect(within(shown).queryByText("Maya Stores")).not.toBeInTheDocument()
  })
})

describe("InvoiceSidePanel customer and print", () => {
  it("shows the printed customer details and offers Print / PDF", async () => {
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
      vi.fn(async (input: string) =>
        String(input).endsWith("/api/documents/sale-1")
          ? json(withContact)
          : json({ shop_name: "Kawave shop" })
      )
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
      await screen.findByRole("button", { name: "Print / PDF" })
    ).toBeInTheDocument()
  })

  it("does not print a return as an invoice", async () => {
    const saleReturn: DocumentView = { ...invoice, doc_type: "sale_return" }
    const fetchMock = vi.fn(async (input: string) =>
      String(input).endsWith("/api/documents/sale-1")
        ? json(saleReturn)
        : json({ shop_name: "Kawave shop" })
    )
    vi.stubGlobal("fetch", fetchMock)
    showPanel(accountant, row({ doc_type: "sale_return" }))
    const shown = await panel()
    await within(shown).findByText("Thank you")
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

  it("leaves out blank customer details", async () => {
    stubApi()
    showPanel(accountant)
    const shown = await panel()
    await within(shown).findByText("Thank you")
    expect(within(shown).queryByText("Address")).toBeNull()
    expect(within(shown).queryByText("Phone")).toBeNull()
  })
})
