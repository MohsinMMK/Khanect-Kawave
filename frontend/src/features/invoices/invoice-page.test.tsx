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
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { DocumentBalances } from "@/lib/document-balances"
import type { RenderDocument } from "@/lib/render-document"
import {
  unrecordedLineIdentity,
  type ActivityEvent,
  type AuthUser,
  type DocumentView,
  type FulfillmentWorkspace,
} from "@/lib/types"
import { InvoicePage } from "./invoice-page"
import {
  invoiceStepState,
  type InvoiceStepState,
} from "./invoice-register-step"

const authMock = vi.hoisted(() => ({ user: null as AuthUser | null }))
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: authMock.user, isLoading: false, isError: false }),
  useOptionalAuthUser: () => authMock.user,
}))

const saleAction = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock("@/features/sell/use-new-sale", () => ({
  useNewSale: () => ({ openSale: saleAction.open, warmSale: vi.fn() }),
}))

function snapshot(overrides: Partial<RenderDocument> = {}): RenderDocument {
  return {
    contract_version: 1,
    document_id: "sale-test",
    document_type: "sale",
    document_number: "SI-TEST-42",
    snapshot_version: 1,
    identity_provenance: "recorded_at_issue",
    issuer: { name: "Shop at issue", address: null, phone: null, email: null },
    party_id: "customer-1",
    customer: {
      name: "Customer at issue",
      address: null,
      phone: null,
      email: "customer@example.test",
    },
    currency: "QAR",
    issued_at: "2026-10-01T09:00:00Z",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [
      {
        line_no: 1,
        line_kind: "accessory",
        quantity: "1.0000",
        unit_price: "100.00",
        gross_amount: "100.00",
        net_amount: "100.00",
        identity: {
          recorded_at_posting: true,
          brand: null,
          product_name: "Frozen cable",
          variant_name: null,
          sku: "CABLE-1",
          service_name: null,
          base_unit_name: null,
          base_unit_symbol: "pc",
          pack_name: null,
          pack_symbol: null,
          transaction_quantity: null,
          transaction_unit_price: null,
          imeis: [],
          serial: null,
        },
      },
    ],
    amounts: {
      subtotal: "100.00",
      discount: "0.00",
      tax: "0.00",
      total: "100.00",
    },
    original_on_account: "100.00",
    terms: {
      payment_terms_days: 14,
      due_on: "2099-10-15",
      provenance: "recorded",
    },
    references: { originating_document_id: null, linked_document_id: null },
    ...overrides,
  }
}

function sale(overrides: Partial<DocumentView> = {}): DocumentView {
  return {
    id: "sale-test",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-TEST-42",
    period_id: "p1",
    party_id: "customer-1",
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: "2026-10-01T09:00:00Z",
    journal_id: "j1",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [
      {
        line_no: 1,
        line_kind: "accessory",
        variant_id: "v1",
        device_id: null,
        service_id: null,
        quantity: "1.0000",
        unit_price: "100.00",
        unit_cost: null,
        line_amount: "100.00",
        memo: "",
        identity: { ...unrecordedLineIdentity, product_name: "Frozen cable" },
      },
    ],
    journal_lines: [],
    settlements: [],
    original_on_account: "100.00",
    render_document: snapshot(),
    render_document_sha256: "a".repeat(64),
    ...overrides,
  }
}

const startingWorkspace: FulfillmentWorkspace = {
  sale_document_id: "sale-test",
  sale_status: "posted",
  delivery_enabled: false,
  immediate_services_enabled: false,
  records: [],
  eligible_lines: [],
}

function owner(capabilities?: string[]): AuthUser {
  return {
    id: "owner-1",
    username: "owner",
    role: "owner",
    capabilities: capabilities ?? [
      "document_export",
      "delivery_request",
      "correction_issue",
    ],
  }
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

let activityEvents: ActivityEvent[] = []
let fulfillmentWorkspace = startingWorkspace
let shownDocument = sale()

function stubApi(balances: DocumentBalances["balances"] | "error") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = String(input)
      if (url.endsWith(`/api/documents/${shownDocument.id}`))
        return json(shownDocument)
      if (url.endsWith("/activity")) return json(activityEvents)
      if (url.endsWith("/reminders")) return json([])
      if (url.endsWith("/share-links")) return json([])
      if (url.includes("/balances"))
        return balances === "error"
          ? json({ error: { code: "x", message: "Unavailable" } }, 500)
          : json({
              business_id: "b",
              document_id: "sale-test",
              balances,
              allocation_detail_availability: "available",
            })
      if (url.includes("/credit-notes"))
        return json({ rows: [], next_before_id: null })
      if (url.includes("/deliveries")) return json([])
      if (url.includes("/fulfillments")) return json(fulfillmentWorkspace)
      if (url.includes("/periods")) return json([])
      // The owner's open customer field lists the shop's customers.
      if (url.endsWith("/api/parties")) return json([])
      return json({})
    })
  )
}

function receivable(open: string) {
  return {
    entry_id: "entry-1",
    entry_kind: "receivable",
    original_amount: "100.00",
    open_amount: open,
    allocated_amount: "0.00",
    allocations: [],
  }
}

function show({
  document = sale(),
  user = owner(),
  fulfillment = startingWorkspace,
  step,
}: {
  document?: DocumentView
  user?: AuthUser
  fulfillment?: FulfillmentWorkspace
  /** Opened from the register with these rows, in order. */
  step?: string[]
} = {}) {
  authMock.user = user
  shownDocument = document
  fulfillmentWorkspace = fulfillment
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
    path: "/documents/$documentId",
    component: () => <InvoicePage document={document} />,
  })
  const other = ["/invoices", "/money", "/customers", "/quotes/$workId"].map(
    (path) =>
      createRoute({ getParentRoute: () => root, path, component: () => null })
  )
  other.push(
    createRoute({
      getParentRoute: () => root,
      path: "/invoices/drafts/$draftId",
      component: () => <p>Draft editor</p>,
    })
  )
  const router = createRouter({
    routeTree: root.addChildren([page, ...other]),
    history: createMemoryHistory({
      initialEntries: [`/documents/${document.id}`],
    }),
  })
  if (step)
    void router.navigate({
      to: "/documents/$documentId",
      params: { documentId: document.id },
      state: invoiceStepState(step),
      replace: true,
    })
  return { ...render(<RouterProvider router={router} />), router }
}

afterEach(() => {
  activityEvents = []
  fulfillmentWorkspace = startingWorkspace
  vi.unstubAllGlobals()
  saleAction.open.mockReset()
})

async function openActions(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", { name: "More for SI-TEST-42" })
  )
  return screen.findByRole("menu")
}

/** On desktop the activity sits in the panel; phones keep it behind a tab. */
async function openActivity(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("complementary", { name: "Invoice details" })
  const tab = screen.queryByRole("tab", { name: "Activity" })
  if (tab) await user.click(tab)
}

describe("InvoicePage", () => {
  it("lays the invoice out as a document canvas: paper, crumb and a facts panel", async () => {
    stubApi([receivable("100.00")])
    const user = userEvent.setup()
    show()
    expect(
      await screen.findByRole("heading", { level: 1, name: "SI-TEST-42" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Back to Invoices" })
    ).toBeInTheDocument()
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" })
    expect(
      within(crumb).getByRole("link", { name: "Invoices" })
    ).toHaveAttribute("href", "/invoices")
    // Opened on its own, the page has no previous and next.
    expect(
      screen.queryByRole("button", { name: "Previous invoice" })
    ).toBeNull()
    expect(
      await screen.findByRole("region", { name: "Customer invoice preview" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument()
    const panel = screen.getByRole("complementary", { name: "Invoice details" })
    expect(await within(panel).findByText("Amount due")).toBeInTheDocument()
    expect(
      within(panel).getByRole("heading", { name: "Details" })
    ).toBeInTheDocument()
    // The owner may still change the customer, so the open Customer field
    // stands in for the Customer fact instead of repeating it.
    expect(
      await within(panel).findByRole("combobox", { name: "Customer" })
    ).toBeInTheDocument()
    expect(within(panel).queryByText("Customer at issue")).toBeNull()
    // By (who made it) and the quote link show only when the server sends
    // them.
    expect(within(panel).queryByText("By")).toBeNull()
    expect(within(panel).queryByText("From")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Hide panel" }))
    expect(
      screen.queryByRole("complementary", { name: "Invoice details" })
    ).toBeNull()
  })

  it("steps to the previous and next invoice when opened from the register", async () => {
    stubApi([receivable("100.00")])
    const user = userEvent.setup()
    const id = sale().id
    const { router } = show({ step: ["doc-before", id, "doc-after"] })
    const previous = await screen.findByRole("button", {
      name: "Previous invoice",
    })
    const next = screen.getByRole("button", { name: "Next invoice" })
    expect(previous).toBeEnabled()
    expect(next).toBeEnabled()
    await user.click(next)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/documents/doc-after")
    )
    // The step replaces the page, carrying the register's rows along.
    expect(
      (router.state.location.state as InvoiceStepState).invoiceIds
    ).toEqual(["doc-before", id, "doc-after"])
  })

  it("links the invoice to its quote and names who made it when sent", async () => {
    stubApi([receivable("0.00")])
    show({
      document: sale({ sales_work_item_id: "work-9", made_by_name: "Sara" }),
    })
    const panel = await screen.findByRole("complementary", {
      name: "Invoice details",
    })
    expect(
      await within(panel).findByRole("link", { name: "Approved quote" })
    ).toHaveAttribute("href", "/quotes/work-9")
    expect(within(panel).getByText("Sara")).toBeInTheDocument()
  })

  it("shows the payment state from live balances and no badge without them", async () => {
    stubApi([receivable("40.00")])
    show({
      document: sale({
        render_document: snapshot({
          terms: {
            payment_terms_days: 14,
            due_on: "2020-01-01",
            provenance: "recorded",
          },
        }),
      }),
    })
    // The Payment and Still owed properties repeat the details' status.
    expect(await screen.findAllByText("Overdue")).not.toHaveLength(0)
    expect(await screen.findAllByText("QAR 40.00")).not.toHaveLength(0)
    cleanup()

    // Without live balances there is no payment badge at all.
    stubApi("error")
    show()
    await screen.findByRole("heading", { level: 1, name: "SI-TEST-42" })
    for (const label of ["Paid", "Partly paid", "Unpaid", "Overdue"])
      expect(screen.queryByText(label)).not.toBeInTheDocument()
  })

  it("opens the after-sales form, allowance proposal and email dialog from Actions", async () => {
    stubApi([receivable("100.00")])
    const user = userEvent.setup()
    show({
      fulfillment: {
        ...startingWorkspace,
        eligible_lines: [
          {
            document_line_id: "line-1",
            line_no: 1,
            line_kind: "accessory",
            sold_quantity: "1.0000",
            returned_quantity: "0.0000",
            assigned_quantity: "0.0000",
            remaining_quantity: "1.0000",
            device_id: null,
            variant_id: "v1",
            service_id: null,
            identity: {
              recorded_at_posting: true,
              product_name: "Frozen cable",
              variant_name: "Cable",
              sku: "CABLE-1",
              base_unit_name: null,
              base_unit_symbol: "pc",
              imeis: [],
              serial: null,
              serial_manufacturer_scope: null,
              service_name: null,
            },
          },
        ],
      },
    })
    await screen.findAllByText("Unpaid")
    await openActivity(user)
    await waitFor(() =>
      expect(screen.getByText("No credit notes yet.")).toBeVisible()
    )
    expect(
      screen.getByText(/The amount left to credit and what is still owed/)
    ).toBeVisible()
    let menu = await openActions(user)
    await user.click(
      within(menu).getByRole("menuitem", { name: "Give a credit note" })
    )
    expect(
      await screen.findByRole("form", { name: "New credit note" })
    ).toBeInTheDocument()
    menu = await openActions(user)
    await user.click(
      within(menu).getByRole("menuitem", { name: "Email invoice" })
    )
    expect(
      await screen.findByRole("dialog", { name: "Email SI-TEST-42" })
    ).toBeInTheDocument()
  })

  it("offers Print and the verified PDF in one dialog and freezes style and paper while uncertain", async () => {
    stubApi([receivable("100.00")])
    const apiFetch = globalThis.fetch
    const artifactBodies: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (String(input).endsWith("/artifacts") && init?.method === "POST") {
          artifactBodies.push(JSON.parse(init.body as string))
          return json({ error: { code: "lost", message: "Lost" } }, 503)
        }
        return apiFetch(input, init)
      })
    )
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole("button", { name: "Print / PDF" }))
    const dialog = await screen.findByRole("dialog", { name: "Print / PDF" })
    expect(within(dialog).getByRole("button", { name: "Print" })).toBeEnabled()
    await user.click(within(dialog).getByLabelText("Document style"))
    await user.click(
      await screen.findByRole("option", { name: "Simple receipt" })
    )
    await user.click(within(dialog).getByLabelText("Paper size"))
    await user.click(
      await screen.findByRole("option", { name: "A5 · 148 × 210 mm" })
    )
    expect(dialog.querySelector(".invoice-paper-a5")).not.toBeNull()
    await user.click(
      within(dialog).getByRole("button", { name: "Download PDF" })
    )
    expect(
      await within(dialog).findByRole("button", {
        name: "Try again",
      })
    ).toBeEnabled()
    expect(artifactBodies[0]).toMatchObject({
      expected_snapshot_version: 1,
      selection: { template: "simple", template_version: 1, paper: "a5" },
    })
    expect(within(dialog).getByLabelText("Paper size")).toBeDisabled()
    expect(within(dialog).getByLabelText("Document style")).toBeDisabled()
  })

  // Which actions a cancelled invoice blocks: invoice-actions.test.ts.
  it("marks a reversed invoice cancelled with no payment state", async () => {
    stubApi([receivable("0.00")])
    show({
      document: sale({ status: "reversed" }),
      fulfillment: { ...startingWorkspace, sale_status: "reversed" },
    })
    // Status and Payment properties both say so, beside the details.
    expect(await screen.findAllByText("Cancelled")).not.toHaveLength(0)
    for (const label of ["Paid", "Partly paid", "Unpaid", "Overdue"])
      expect(screen.queryByText(label)).not.toBeInTheDocument()
  })

  it("treats a posted invoice with the server's cancelled flag as cancelled, credit-note card included", async () => {
    // A cancel keeps the invoice `posted`; only `reversed` marks it.
    stubApi([receivable("100.00")])
    const user = userEvent.setup()
    show({ document: sale({ status: "posted", reversed: true }) })
    // Status and Payment properties both say so, beside the details.
    expect(await screen.findAllByText("Cancelled")).not.toHaveLength(0)
    for (const label of ["Paid", "Partly paid", "Unpaid", "Overdue"])
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    await openActivity(user)
    expect(
      await screen.findByText("Cancelled invoices cannot take credit notes.")
    ).toBeInTheDocument()
  })

  it("retries failed activity in place and shows it newest first with actors and links", async () => {
    activityEvents = Array.from({ length: 7 }, (_, index) => ({
      at: `2026-10-0${index + 1}T09:00:00Z`,
      kind: index === 0 ? "posted" : "payment_received",
      label: index === 0 ? "Invoice saved" : `Payment ${index}`,
      actor_name: index === 0 ? "Sara" : undefined,
      detail: index === 0 ? "QAR 100.00" : undefined,
      document_id: index === 6 ? "receipt-6" : undefined,
    }))
    stubApi([receivable("100.00")])
    const apiFetch = globalThis.fetch
    let attempts = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (String(input).endsWith("/activity") && attempts++ === 0)
          return json({ error: { code: "internal", message: "Down" } }, 500)
        return apiFetch(input, init)
      })
    )
    const user = userEvent.setup()
    show()
    // A failed activity load keeps the page and retries in place.
    await openActivity(user)
    expect(await screen.findByText("Activity unavailable")).toBeInTheDocument()
    expect(await screen.findAllByText("Unpaid")).not.toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Try again" }))
    const section = (
      await screen.findByRole("heading", { level: 2, name: "Activity" })
    ).closest("section") as HTMLElement
    const latest = await within(section).findByRole("list", {
      name: "Latest activity",
    })
    const items = within(latest).getAllByRole("listitem")
    expect(items).toHaveLength(5)
    // The API is oldest first; the page reads newest first.
    expect(items[0]).toHaveTextContent("Payment 6")
    expect(
      within(items[0]).getByRole("link", { name: "Payment 6" })
    ).toHaveAttribute("href", "/documents/receipt-6")
    expect(within(items[1]).queryByRole("link")).toBeNull()
    expect(items[4]).toHaveTextContent("Payment 2")
    expect(
      within(section).queryByRole("list", { name: "Earlier activity" })
    ).toBeNull()
    await user.click(
      within(section).getByRole("button", { name: "Show 2 earlier events" })
    )
    const earlier = within(section).getByRole("list", {
      name: "Earlier activity",
    })
    const oldest = within(earlier)
      .getAllByRole("listitem")
      .at(-1) as HTMLElement
    expect(oldest).toHaveTextContent("Invoice saved")
    expect(oldest).toHaveTextContent("QAR 100.00")
    expect(oldest).toHaveTextContent("Sara")
    expect(oldest.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-10-01T09:00:00Z"
    )
    expect(
      within(section).getByRole("button", { name: "Hide earlier activity" })
    ).toBeInTheDocument()
  })

  it("opens Send reminder and Share link from Actions only while they apply", async () => {
    stubApi([receivable("40.00")])
    const user = userEvent.setup()
    show()
    await screen.findAllByText("Partly paid")
    let menu = await openActions(user)
    await user.click(
      within(menu).getByRole("menuitem", { name: "Send reminder" })
    )
    const reminder = await screen.findByRole("dialog", {
      name: "Send payment reminder",
    })
    expect(
      within(reminder).getByRole("region", { name: "Email summary" })
    ).toHaveTextContent("Still owed now: QAR 40.00")
    await user.click(within(reminder).getByRole("button", { name: "Cancel" }))
    menu = await openActions(user)
    await user.click(within(menu).getByRole("menuitem", { name: "Share link" }))
    expect(
      await screen.findByRole("dialog", { name: "Share invoice link" })
    ).toBeInTheDocument()
  })
})
