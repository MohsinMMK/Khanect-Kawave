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
import { roleCapabilities } from "@/test/permission-fixtures"
import type { InvoiceFulfillmentState } from "./invoice-actions"
import { InvoiceDetail } from "./invoice-detail"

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

const fulfillmentWorkspace: FulfillmentWorkspace = {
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

function stubApi(balances: DocumentBalances["balances"] | "error") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = String(input)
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
  fulfillment = { state: "ready", workspace: fulfillmentWorkspace },
  onReverse = vi.fn(),
  settingsSettled = true,
}: {
  document?: DocumentView
  user?: AuthUser
  fulfillment?: InvoiceFulfillmentState
  onReverse?: () => void
  settingsSettled?: boolean
} = {}) {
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
    component: () => (
      <InvoiceDetail
        document={document}
        back={<a href="/invoices">Back to Invoices</a>}
        partyName="Customer today"
        shopName="Shop today"
        settingsSettled={settingsSettled}
        user={user}
        fulfillment={fulfillment}
        onReverse={onReverse}
        onReload={async () => document}
      />
    ),
  })
  const other = ["/invoices", "/money", "/parties/$partyId"].map((path) =>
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
  return render(<RouterProvider router={router} />)
}

const originalWidth = window.innerWidth
afterEach(() => {
  activityEvents = []
  vi.unstubAllGlobals()
  saleAction.open.mockReset()
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: originalWidth,
  })
})

async function openActions(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Actions" }))
  return screen.findByRole("menu")
}

describe("InvoiceDetail", () => {
  it("has one level-one title and a print-hidden paper preview one level down", async () => {
    stubApi([receivable("100.00")])
    show()
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Invoice SI-TEST-42",
      })
    ).toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    const paper = screen.getByRole("region", {
      name: "Customer invoice preview",
    })
    expect(paper).toHaveClass("print:hidden")
    expect(
      within(paper).getByRole("heading", { level: 2, name: "Shop at issue" })
    ).toBeInTheDocument()
    expect(screen.getByText("Saved")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Print / PDF" })
    ).toBeInTheDocument()
    // Due date and terms are facts; the paper shows the items.
    expect(
      screen.getByRole("region", { name: "Invoice facts" })
    ).toHaveTextContent("Due 15 Oct 2099 · 14-day terms")
    expect(
      screen.queryByRole("heading", { name: "Items", level: 2 })
    ).not.toBeInTheDocument()
  })

  it("shows the current payment state and outstanding amount from live balances", async () => {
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
    expect(await screen.findByText("Overdue")).toBeInTheDocument()
    expect(screen.getByText("Current payment status:")).toHaveClass("sr-only")
    expect(
      screen.getByRole("region", { name: "Invoice facts" })
    ).toHaveTextContent("Still owed now: QAR 40.00")
  })

  it("shows no payment badge while live balances are unavailable", async () => {
    stubApi("error")
    show()
    await screen.findAllByText("Current balance unavailable")
    for (const label of ["Paid", "Partly paid", "Unpaid", "Overdue"])
      expect(screen.queryByText(label)).not.toBeInTheDocument()
  })

  it("puts every invoice action in one menu with routes and handlers", async () => {
    stubApi([receivable("100.00")])
    const onReverse = vi.fn()
    const user = userEvent.setup()
    show({ onReverse })
    await screen.findByText("Unpaid")
    let menu = await openActions(user)
    expect(
      within(menu).getByRole("menuitem", { name: "Start return" })
    ).toHaveAttribute("href", "/invoices?returnFor=sale-test")
    expect(
      within(menu).getByRole("menuitem", { name: "Take payment" })
    ).toHaveAttribute("href", "/money?task=customer-payment&party=customer-1")
    expect(
      within(menu).getByRole("menuitem", { name: "View customer" })
    ).toHaveAttribute("href", "/parties/customer-1")
    await user.click(
      within(menu).getByRole("menuitem", { name: "Start replacement sale" })
    )
    expect(saleAction.open).toHaveBeenCalledWith("sale-test")
    menu = await openActions(user)
    await user.click(
      within(menu).getByRole("menuitem", { name: "Cancel invoice" })
    )
    expect(onReverse).toHaveBeenCalledOnce()
    // Start return appears only in the Actions menu.
    expect(screen.queryByText("Start return")).not.toBeInTheDocument()
  })

  it("keeps unavailable actions visible with their reasons", async () => {
    stubApi([])
    const user = userEvent.setup()
    show({
      document: sale({
        party_id: null,
        original_on_account: "0.00",
        render_document: snapshot({
          party_id: null,
          customer: null,
          original_on_account: "0.00",
        }),
      }),
      user: {
        ...owner(roleCapabilities("cashier", { delivery_request: false })),
        role: "cashier",
      },
      fulfillment: {
        state: "ready",
        workspace: {
          ...fulfillmentWorkspace,
          records: [
            {
              status: "pending",
            } as FulfillmentWorkspace["records"][0],
          ],
        },
      },
    })
    await screen.findByText("Paid")
    const menu = await openActions(user)
    const payment = within(menu).getByRole("menuitem", {
      name: /Take payment/,
    })
    expect(payment).toHaveAttribute("aria-disabled", "true")
    expect(payment).toHaveAccessibleDescription(
      "No customer account on this invoice"
    )
    expect(
      within(menu).getByRole("menuitem", { name: /Email invoice/ })
    ).toHaveAccessibleDescription(
      "You do not have permission to email documents"
    )
    expect(
      within(menu).getByRole("menuitem", { name: /Cancel invoice/ })
    ).toHaveAccessibleDescription(
      "Only owner or accountant can cancel an invoice"
    )
    expect(
      within(menu).getByRole("menuitem", { name: /Give a credit note/ })
    ).toHaveAccessibleDescription(
      "Only owner or accountant can give credit notes"
    )
  })

  it("opens the after-sales form, allowance proposal and email dialog from Actions", async () => {
    stubApi([receivable("100.00")])
    const user = userEvent.setup()
    show({
      fulfillment: {
        state: "ready",
        workspace: {
          ...fulfillmentWorkspace,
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
      },
    })
    await screen.findByText("Unpaid")
    await waitFor(() =>
      expect(screen.getByText("No credit notes yet.")).toBeVisible()
    )
    expect(
      screen.getByText(/The amount left to credit and what is still owed/)
    ).toBeVisible()
    expect(
      screen.queryByText(/server checks remaining/)
    ).not.toBeInTheDocument()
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

  it("holds Email and Print / PDF until shop settings answer", async () => {
    stubApi([receivable("100.00")])
    const user = userEvent.setup()
    show({ settingsSettled: false })
    await screen.findByText("Unpaid")
    expect(
      screen.queryByRole("button", { name: "Print / PDF" })
    ).not.toBeInTheDocument()
    const menu = await openActions(user)
    const email = within(menu).getByRole("menuitem", { name: /Email invoice/ })
    expect(email).toHaveAttribute("aria-disabled", "true")
    expect(email).toHaveAccessibleDescription("Loading shop settings…")
  })

  it("offers verified PDF download in the same Print / PDF dialog", async () => {
    stubApi([receivable("100.00")])
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole("button", { name: "Print / PDF" }))
    const dialog = await screen.findByRole("dialog", { name: "Print / PDF" })
    expect(
      within(dialog).getByRole("button", { name: "Download PDF" })
    ).toBeEnabled()
    expect(within(dialog).getByRole("button", { name: "Print" })).toBeEnabled()
  })

  it("uses the print style and paper for the verified PDF and freezes them while uncertain", async () => {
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
    await user.selectOptions(
      within(dialog).getByLabelText("Document style"),
      "simple"
    )
    await user.selectOptions(within(dialog).getByLabelText("Paper size"), "a5")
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

  it("copies the document ID", async () => {
    stubApi([receivable("100.00")])
    const writeText = vi.fn(async () => undefined)
    const user = userEvent.setup()
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    show()
    const menu = await openActions(user)
    await user.click(
      within(menu).getByRole("menuitem", { name: "Copy support reference" })
    )
    expect(writeText).toHaveBeenCalledWith("sale-test")
  })

  it("shows items instead of inline paper on phones", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    stubApi([receivable("100.00")])
    show()
    expect(
      await screen.findByRole("heading", { name: "Items", level: 2 })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Customer invoice preview" })
    ).not.toBeInTheDocument()
  })

  it("marks a reversed invoice and blocks return and reversal", async () => {
    stubApi([receivable("0.00")])
    const user = userEvent.setup()
    show({
      fulfillment: {
        state: "ready",
        workspace: { ...fulfillmentWorkspace, sale_status: "reversed" },
      },
    })
    expect(await screen.findByText("Cancelled")).toBeInTheDocument()
    const menu = await openActions(user)
    expect(
      within(menu).getByRole("menuitem", { name: /Start return/ })
    ).toHaveAccessibleDescription("Cancelled invoices cannot be returned")
    expect(
      within(menu).getByRole("menuitem", { name: /Cancel invoice/ })
    ).toHaveAccessibleDescription("This invoice is already cancelled")
    for (const label of ["Paid", "Partly paid", "Unpaid", "Overdue"])
      expect(screen.queryByText(label)).not.toBeInTheDocument()
  })

  it("duplicates into a new draft without device lines, reference or memo", async () => {
    stubApi([receivable("100.00")])
    const stubbed = globalThis.fetch as unknown as (
      input: string,
      init?: RequestInit
    ) => Promise<Response>
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (String(input).endsWith("/api/invoice-drafts")) {
          posts.push(JSON.parse(init?.body as string))
          return json({ id: "draft-copy", status: "open", version: 1 }, 201)
        }
        return stubbed(input, init)
      })
    )
    const base = sale()
    const document = sale({
      memo: "Staff only",
      lines: [
        base.lines[0],
        {
          ...base.lines[0],
          line_no: 2,
          line_kind: "device",
          device_id: "device-1",
          variant_id: "phone",
          unit_price: "900.00",
        },
        {
          ...base.lines[0],
          line_no: 3,
          line_kind: "service",
          variant_id: null,
          service_id: "service-1",
          unit_price: "50.00",
        },
      ],
      render_document: snapshot({
        presentation: {
          customer_reference: "PO-9",
          customer_notes: "Deliver to gate 2",
        },
      }),
    })
    const user = userEvent.setup()
    show({ document })
    await screen.findByText("Unpaid")
    const menu = await openActions(user)
    await user.click(
      within(menu).getByRole("menuitem", { name: "Duplicate as new invoice" })
    )
    expect(await screen.findByText("Draft editor")).toBeInTheDocument()
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({
      content: {
        party_id: "customer-1",
        memo: null,
        customer_reference: null,
        customer_notes: "Deliver to gate 2",
        discount_amount: "0.00",
        lines: [
          {
            kind: "accessory",
            variant_id: "v1",
            quantity: "1",
            unit_price: "100.00",
            pack_version_id: null,
          },
          { kind: "service", service_id: "service-1", unit_price: "50.00" },
        ],
      },
    })
  })

  it("shows activity newest first with icons, actors and permitted document links", async () => {
    activityEvents = Array.from({ length: 7 }, (_, index) => ({
      at: `2026-10-0${index + 1}T09:00:00Z`,
      kind: index === 0 ? "posted" : "payment_received",
      label: index === 0 ? "Invoice saved" : `Payment ${index}`,
      actor_name: index === 0 ? "Sara" : undefined,
      detail: index === 0 ? "QAR 100.00" : undefined,
      document_id: index === 6 ? "receipt-6" : undefined,
    }))
    stubApi([receivable("100.00")])
    const user = userEvent.setup()
    show()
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

  it("keeps the page when activity fails and retries it in place", async () => {
    stubApi([receivable("100.00")])
    const apiFetch = globalThis.fetch
    let attempts = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (String(input).endsWith("/activity")) {
          attempts += 1
          return attempts === 1
            ? json({ error: { code: "internal", message: "Down" } }, 500)
            : json([])
        }
        return apiFetch(input, init)
      })
    )
    const user = userEvent.setup()
    show()
    expect(await screen.findByText("Activity unavailable")).toBeInTheDocument()
    expect(screen.getByText("Unpaid")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByText("No activity recorded yet.")
    ).toBeInTheDocument()
  })

  it("opens Send reminder and Share link from Actions only while they apply", async () => {
    stubApi([receivable("40.00")])
    const user = userEvent.setup()
    show()
    await screen.findByText("Partly paid")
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

  it("explains why a paid invoice takes no reminder", async () => {
    stubApi([receivable("0.00")])
    const user = userEvent.setup()
    show()
    await screen.findByText("Paid")
    const menu = await openActions(user)
    const item = within(menu).getByRole("menuitem", { name: /Send reminder/ })
    expect(item).toHaveAttribute("aria-disabled", "true")
    expect(item).toHaveAccessibleDescription(
      "Nothing is still owed on this invoice"
    )
    expect(
      within(menu).getByRole("menuitem", { name: "Share link" })
    ).not.toHaveAttribute("aria-disabled", "true")
  })
})
