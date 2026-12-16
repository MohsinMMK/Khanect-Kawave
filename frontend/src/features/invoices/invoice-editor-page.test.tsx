import { hasRetainedPosting } from "@/components/command-palette/retained-posting-guard"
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
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type {
  InvoiceDraftContent,
  InvoiceDraftView,
} from "@/lib/invoice-drafts"
import type { AuthUser } from "@/lib/types"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { keys } from "@/lib/query-keys"
import { InvoiceDraftPage } from "./invoice-draft-page"
import { createdInvoiceDraftHandoffs } from "./invoice-draft-handoff"
import { NewInvoicePage } from "./new-invoice-page"
import {
  validateNewInvoiceSearch,
  type NewInvoiceSearch,
} from "./invoice-search"

const authMock = vi.hoisted(() => ({
  user: {
    id: "owner-1",
    username: "owner",
    role: "owner",
    capabilities: [],
  } as unknown as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({ user: authMock.user, isLoading: false, isError: false }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  createdInvoiceDraftHandoffs.clear()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function apiError(code: string, status: number, message = code) {
  return json({ error: { code, message } }, status)
}

type Call = { method: string; url: string; body: unknown }

const customers = [
  {
    id: "customer-1",
    display_name: "Maya Stores",
    is_customer: true,
    is_supplier: false,
    is_active: true,
    effective_customer_payment_terms_days: 30,
    entity_type: "company",
    contact_name: "Maya Haddad",
    address: "Shop 4, Salwa Road\nDoha",
    phone: "+974 5555 1234",
    email: null,
  },
]

const variants = [
  {
    id: "variant-phone",
    sku: "PHONE-1",
    barcode: null,
    name: "Phone 15",
    tracking_mode: "serialized",
    base_selling_price: "1000.00",
    base_unit_symbol: null,
    is_active: true,
  },
  {
    id: "variant-cable",
    sku: "CABLE-1",
    barcode: "CABLE-BAR",
    name: "USB-C Cable",
    tracking_mode: "quantity",
    base_selling_price: "15.00",
    base_unit_symbol: "pc",
    is_active: true,
  },
]

const services = [
  { id: "service-repair", name: "Screen repair", is_active: true },
]

const phone = {
  id: "device-1",
  variant_id: "variant-phone",
  condition_at_acquisition: "new",
  status: "available",
  acquisition_cost: null,
  current_cost: null,
  notes: "",
  identifiers: [{ id: "i1", kind: "imei", value: "356000000000001" }],
  warranties: [],
}

const october = {
  id: "period-1",
  name: "October",
  starts_on: "2026-10-01",
  ends_on: "2026-10-31",
  status: "open",
}

function priceFor(url: URL) {
  const id = url.searchParams.get("item_id")
  const party = url.searchParams.get("party_id")
  const price =
    id === "variant-phone"
      ? "1000.00"
      : id === "variant-cable"
        ? party === "customer-1"
          ? "12.00"
          : "15.00"
        : "50.00"
  return {
    price,
    source_type: party ? "price_group" : "base",
    source_label: party ? "Customer price" : "Base price",
    price_group_id: null,
  }
}

function draftView(
  overrides: Partial<InvoiceDraftView> & { content?: InvoiceDraftContent }
): InvoiceDraftView {
  return {
    id: "draft-1",
    status: "open",
    version: 1,
    party_id: null,
    party_name: null,
    content: {},
    line_count: 0,
    estimated_gross: null,
    created_by_user_id: "owner-1",
    created_by_name: "owner",
    updated_by_user_id: null,
    created_at: "2026-10-08T08:00:00Z",
    updated_at: "2026-10-08T08:00:00Z",
    consumed_document_id: null,
    consumed_document_number: null,
    consumed_at: null,
    discarded_at: null,
    ...overrides,
  }
}

/** A draft with one customer-priced cable line, reference and notes. */
function cableDraft(version = 4): InvoiceDraftView {
  return draftView({
    version,
    party_id: "customer-1",
    party_name: "Maya Stores",
    content: {
      party_id: "customer-1",
      memo: "Theirs",
      discount_amount: "0.00",
      customer_reference: "PO-77",
      customer_notes: "Gate 2",
      lines: [
        {
          client_line_id: "line-1",
          kind: "accessory",
          variant_id: "variant-cable",
          quantity: "2",
          unit_price: "12.00",
          pack_version_id: null,
        },
      ],
    },
  })
}

function promotionNet(body: unknown): string {
  const lines = (body as { lines: { gross: string }[] }).lines
  return lines.reduce((sum, line) => sum + Number(line.gross), 0).toFixed(2)
}

/** The 0081 preview flags: staff discounts replace promotions. */
function replacedBy(body: unknown) {
  const request = body as {
    lines: { discount_amount?: string; discount_percent?: string }[]
    manual_discount_amount?: string
  }
  const line = request.lines.some(
    (item) => item.discount_amount || item.discount_percent
  )
  const manual = Boolean(request.manual_discount_amount)
  return {
    promotions_applied: !line && !manual,
    promotions_replaced_by: line
      ? "line_discount"
      : manual
        ? "manual_discount"
        : null,
  }
}

/** Stubs the API; `handle` answers first, then shared catalog defaults. */
function stubApi(
  handle: (call: Call) => Response | Promise<Response> | undefined
) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = input instanceof Request ? input.url : input.toString()
      const url = new URL(raw, "http://localhost")
      const call: Call = {
        method: init?.method ?? "GET",
        url: raw,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      }
      calls.push(call)
      const answer = await handle(call)
      if (answer) return answer
      const path = url.pathname
      if (path === "/api/transaction-date")
        return json(foundationDateReadiness("2026-10-08"))
      if (path === "/api/periods/open") return json([october])
      if (path === "/api/parties") return json(customers)
      if (path === "/api/variants" || path === "/api/pos/sell-variants")
        return json(variants)
      if (path === "/api/services") return json(services)
      if (path === "/api/settings")
        return json({
          shop_name: "Kawave shop",
          tax_status: "not_configured",
          capabilities: { warranties: true },
        })
      if (path === "/api/pricing/resolve") return json(priceFor(url))
      if (path === "/api/promotions/preview")
        return json({
          discount: "0.00",
          net: promotionNet(call.body),
          token: "promo-token",
          ...replacedBy(call.body),
        })
      if (path === "/api/devices") {
        return json(
          url.searchParams.get("imei") === "356000000000001" ? [phone] : []
        )
      }
      if (path === "/api/devices/device-1") return json(phone)
      if (path === "/api/catalog/barcodes/CABLE-BAR")
        return json({ ...variants[1], base_unit_id: "unit-each" })
      if (path.startsWith("/api/catalog/barcodes/"))
        return apiError("not_found", 404)
      if (path === "/api/invoice-drafts/page")
        return json({ items: [], next_cursor: null })
      return json([])
    })
  )
  return calls
}

function renderInvoices(path: string) {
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
  const listRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices",
    component: () => <p>Invoices register</p>,
  })
  const newRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices/new",
    validateSearch: validateNewInvoiceSearch,
    component: function NewInvoiceFixture() {
      const search = newRoute.useSearch() as NewInvoiceSearch
      return <NewInvoicePage customer={search.customer ?? null} />
    },
  })
  const draftRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/invoices/drafts/$draftId",
    component: function DraftFixture() {
      const { draftId } = draftRoute.useParams()
      return <InvoiceDraftPage key={draftId} draftId={draftId} />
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
      draftRoute,
      documentRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  return { ...render(<RouterProvider router={router} />), router, queryClient }
}

function autosaveStatus() {
  return document
    .querySelector('[data-slot="autosave-indicator"]')
    ?.getAttribute("data-status")
}

function draftWrites(calls: Call[], method: "POST" | "PUT") {
  return calls.filter(
    (call) => call.method === method && call.url.includes("/api/invoice-drafts")
  )
}

async function scan(user: ReturnType<typeof userEvent.setup>, code: string) {
  const field = await screen.findByRole("combobox", { name: "Add item" })
  await waitFor(() => expect(field).toBeEnabled())
  await user.type(field, `${code}{Enter}`)
}

/** A draft API that stores content and increments versions. */
function draftStore(initial: InvoiceDraftView | null = null) {
  let current = initial
  return {
    get current() {
      return current
    },
    handle(call: Call): Response | undefined {
      if (call.url.endsWith("/api/invoice-drafts") && call.method === "POST") {
        const body = call.body as { content: InvoiceDraftContent }
        current = draftView({
          version: 1,
          content: body.content,
          party_id: body.content.party_id ?? null,
        })
        return json(current, 201)
      }
      if (!current || !call.url.includes(`/api/invoice-drafts/${current.id}`))
        return undefined
      if (call.method === "PUT") {
        const body = call.body as {
          expected_version: number
          content: InvoiceDraftContent
        }
        if (body.expected_version !== current.version)
          return apiError("invoice_draft_changed", 409)
        current = {
          ...current,
          version: current.version + 1,
          content: body.content,
        }
        return json(current)
      }
      if (call.method === "GET") return json(current)
      return undefined
    },
  }
}

/** The editor's Save invoice button (the header copy comes first). */
function saveButton() {
  return screen.getAllByRole("button", { name: "Save invoice" })[0]
}

/** The editor's payment terms summary, apart from the kept-mounted sheet. */
function termsField() {
  const field = document.querySelector<HTMLElement>(
    '[data-slot="invoice-terms"]'
  )
  if (!field) throw new Error("No payment terms field")
  return within(field)
}

/** Content of the latest autosave. */
function lastDraftContent(calls: Call[]): InvoiceDraftContent | undefined {
  const body = draftWrites(calls, "PUT").at(-1)?.body as
    | { content: InvoiceDraftContent }
    | undefined
  return body?.content
}

/** The cable draft with extra saved content (terms, discounts). */
function cableDraftWith(
  content: Partial<InvoiceDraftContent>,
  version = 4
): InvoiceDraftView {
  const base = cableDraft(version)
  return { ...base, content: { ...base.content, ...content } }
}

/** A cable draft with nothing behind More details except `content`. */
function bareDraft(content: Partial<InvoiceDraftContent> = {}) {
  return draftView({
    version: 2,
    party_id: "customer-1",
    party_name: "Maya Stores",
    content: {
      party_id: "customer-1",
      memo: "",
      discount_amount: "0.00",
      customer_reference: "",
      customer_notes: "",
      lines: [cableLine],
      ...content,
    },
  })
}

const cableLine = cableDraft().content.lines![0]

function salePosts(calls: Call[]) {
  return calls.filter(
    (call) => call.url.endsWith("/api/sales") && call.method === "POST"
  )
}

function postedSale(call: Call) {
  return call.url.endsWith("/api/sales") && call.method === "POST"
    ? json({ id: "sale-81", doc_number: "SI-81", party_id: "customer-1" }, 201)
    : undefined
}

/** Opens the one Save invoice sheet once the draft is saved. */
async function openSaveSheet(
  user: ReturnType<typeof userEvent.setup>,
  automaticPeriod = true
) {
  await waitFor(() => expect(autosaveStatus()).toBe("saved"))
  const open = saveButton()
  await waitFor(() => expect(open).toBeEnabled())
  await user.click(open)
  const sheet = await screen.findByRole("dialog", { name: "Save invoice" })
  // October holds the business date, so the period is chosen automatically.
  if (automaticPeriod)
    await waitFor(() =>
      expect(
        within(sheet).queryByRole("combobox", { name: "Accounting period" })
      ).not.toBeInTheDocument()
    )
  return sheet
}

/** Opens the sheet and puts the amount on account. */
async function openSheetOnAccount(
  user: ReturnType<typeof userEvent.setup>,
  amount: string
) {
  const sheet = await openSaveSheet(user)
  await user.type(within(sheet).getByLabelText("On account QAR"), amount)
  return sheet
}

function submitSheet(
  user: ReturnType<typeof userEvent.setup>,
  sheet: HTMLElement
) {
  return user.click(within(sheet).getByRole("button", { name: "Save invoice" }))
}

async function pickSheetDate(
  user: ReturnType<typeof userEvent.setup>,
  sheet: HTMLElement,
  iso: string
) {
  const trigger = within(sheet).getByRole("button", { name: /^Date/ })
  await waitFor(() => expect(trigger).toBeEnabled())
  await user.click(trigger)
  const day = within(await screen.findByRole("grid"))
    .getAllByRole("button")
    .find((button) => button.dataset.day === iso)
  if (!day) throw new Error(`No calendar day ${iso}`)
  await user.click(day)
}

/** Readiness that allows past dates, with lot facts for the cable. */
function stubBackdating(call: Call) {
  if (call.url.endsWith("/api/transaction-date"))
    return json({
      ...foundationDateReadiness("2026-10-08"),
      can_post_historical: true,
      historical_posting_enabled: true,
    })
  if (call.url.includes("/api/variants/variant-cable/lot-settings"))
    return json({
      variant_id: "variant-cable",
      lot_tracking: false,
      expiry_tracking: false,
      alert_window_days: 0,
    })
  return undefined
}

/** Holds the first draft POST until the test releases it. */
function heldFirstSave(store: ReturnType<typeof draftStore>) {
  let completeSave!: (response: Response) => void
  const saved = new Promise<Response>((resolve) => {
    completeSave = resolve
  })
  let response: Response | undefined
  return {
    handle(call: Call) {
      const result = store.handle(call)
      if (call.url.endsWith("/api/invoice-drafts") && call.method === "POST") {
        response = result
        return saved
      }
      return result
    },
    async release() {
      expect(response).toBeDefined()
      await act(async () => {
        completeSave(response!)
        await saved
      })
    },
  }
}

describe("InvoiceEditorPage", () => {
  it("hands search focus to a new draft once, never to another draft or on a revisit", async () => {
    // The first add hands focus to the saved draft, and only once.
    const store = draftStore()
    stubApi((call) => store.handle(call))
    const user = userEvent.setup()
    const first = renderInvoices("/invoices/new")
    await scan(user, "CABLE-BAR")
    await waitFor(() =>
      expect(first.router.state.location.pathname).toBe(
        "/invoices/drafts/draft-1"
      )
    )
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Add item" })).toHaveFocus()
    )
    expect(createdInvoiceDraftHandoffs.has("draft-1")).toBe(false)
    await act(async () => {
      await first.router.navigate({ to: "/invoices", ignoreBlocker: true })
    })
    await screen.findByText("Invoices register")
    await act(async () => {
      await first.router.navigate({
        to: "/invoices/drafts/$draftId",
        params: { draftId: "draft-1" },
      })
    })
    expect(
      await screen.findByRole("combobox", { name: "Add item" })
    ).not.toHaveFocus()
    first.unmount()

    // Opening another draft during the first save never takes the focus.
    for (const cached of [false, true]) {
      vi.unstubAllGlobals()
      createdInvoiceDraftHandoffs.clear()
      const held = heldFirstSave(draftStore())
      const otherDraft = { ...cableDraft(), id: "draft-2" }
      const calls = stubApi((call) =>
        call.url.endsWith("/api/invoice-drafts/draft-2")
          ? json(otherDraft)
          : held.handle(call)
      )
      const { router, queryClient, unmount } = renderInvoices("/invoices/new")
      if (cached)
        queryClient.setQueryData(keys.invoiceDraft("draft-2"), otherDraft)
      await scan(user, "CABLE-BAR")
      await waitFor(() => expect(draftWrites(calls, "POST")).toHaveLength(1))
      await act(async () => {
        void router.navigate({
          to: "/invoices/drafts/$draftId",
          params: { draftId: "draft-2" },
          replace: true,
          ignoreBlocker: true,
        })
      })
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/invoices/drafts/draft-2")
      )
      expect(
        await screen.findByRole("combobox", { name: "Add item" })
      ).not.toHaveFocus()
      unmount()
      await held.release()
    }
  })

  it("does not hand off focus when a customer change created the draft or search was left during the save", async () => {
    const held = heldFirstSave(draftStore())
    const calls = stubApi((call) => held.handle(call))
    const user = userEvent.setup()
    const view = renderInvoices("/invoices/new")
    await user.type(
      await screen.findByRole("combobox", { name: "Customer" }),
      "Maya"
    )
    await user.click(await screen.findByRole("option", { name: /Maya Stores/ }))
    await waitFor(() => expect(draftWrites(calls, "POST")).toHaveLength(1))
    await scan(user, "CABLE-BAR")
    await screen.findByRole("button", { name: /Remove USB-C Cable/ })
    expect(screen.getByRole("combobox", { name: "Add item" })).toHaveFocus()
    await held.release()
    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe(
        "/invoices/drafts/draft-1"
      )
    )
    expect(
      await screen.findByRole("combobox", { name: "Add item" })
    ).not.toHaveFocus()
    cleanup()

    for (const destination of ["elsewhere", "tab"] as const) {
      vi.unstubAllGlobals()
      createdInvoiceDraftHandoffs.clear()
      const next = heldFirstSave(draftStore())
      const writes = stubApi((call) => next.handle(call))
      const { router } = renderInvoices("/invoices/new")
      render(<input aria-label="Elsewhere" />)
      await scan(user, "CABLE-BAR")
      await waitFor(() => expect(draftWrites(writes, "POST")).toHaveLength(1))
      if (destination === "tab") {
        await user.tab()
        expect(
          screen.getByRole("button", { name: "Scan with camera" })
        ).toHaveFocus()
      } else {
        await user.click(screen.getByRole("textbox", { name: "Elsewhere" }))
      }
      await next.release()
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/invoices/drafts/draft-1")
      )
      await screen.findByRole("heading", { name: "Invoice draft" })
      if (destination === "elsewhere")
        expect(screen.getByRole("textbox", { name: "Elsewhere" })).toHaveFocus()
      expect(
        screen.getByRole("combobox", { name: "Add item" })
      ).not.toHaveFocus()
      cleanup()
    }
  })

  it("adds by IMEI scan, barcode and autocomplete, creating the draft once, autosaving each version and repricing for the customer", async () => {
    const store = draftStore()
    const calls = stubApi((call) => store.handle(call))
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices/new")
    expect(
      await screen.findByRole("heading", { name: "New invoice" })
    ).toBeInTheDocument()

    await scan(user, "356000000000001")
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/invoices/drafts/draft-1")
    )
    expect(draftWrites(calls, "POST")).toHaveLength(1)
    expect(draftWrites(calls, "POST")[0].body).toMatchObject({
      content: {
        party_id: null,
        lines: [
          { kind: "device", device_id: "device-1", unit_price: "1000.00" },
        ],
      },
    })
    expect(
      await screen.findByRole("heading", { name: "Invoice draft" })
    ).toBeInTheDocument()

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Add item" })).toHaveFocus()
    )
    await user.keyboard("CABLE-BAR{Enter}")
    await waitFor(() => expect(draftWrites(calls, "PUT")).toHaveLength(1))
    expect(draftWrites(calls, "PUT")[0].body).toMatchObject({
      expected_version: 1,
      content: {
        lines: [
          { kind: "device", device_id: "device-1" },
          {
            kind: "accessory",
            variant_id: "variant-cable",
            quantity: "1",
            unit_price: "15.00",
          },
        ],
      },
    })
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))

    await user.type(
      screen.getByRole("combobox", { name: "Add item" }),
      "Screen"
    )
    await user.click(
      await screen.findByRole("option", { name: /Screen repair/ })
    )
    await waitFor(() => expect(draftWrites(calls, "PUT")).toHaveLength(2))
    expect(draftWrites(calls, "PUT")[1].body).toMatchObject({
      expected_version: 2,
      content: {
        lines: [
          { kind: "device" },
          { kind: "accessory" },
          {
            kind: "service",
            service_id: "service-repair",
            unit_price: "50.00",
          },
        ],
      },
    })
    expect(draftWrites(calls, "POST")).toHaveLength(1)
    expect(screen.getByRole("combobox", { name: "Add item" })).toHaveFocus()
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))

    // Choosing a customer reprices the lines that follow customer prices.
    await user.type(screen.getByRole("combobox", { name: "Customer" }), "Maya")
    await user.click(await screen.findByRole("option", { name: /Maya Stores/ }))
    await waitFor(() => expect(draftWrites(calls, "PUT")).toHaveLength(3))
    expect(draftWrites(calls, "PUT")[2].body).toMatchObject({
      expected_version: 3,
      content: {
        party_id: "customer-1",
        lines: [
          { kind: "device", unit_price: "1000.00" },
          { variant_id: "variant-cable", unit_price: "12.00" },
          { kind: "service" },
        ],
      },
    })
    await user.click(screen.getByRole("tab", { name: "Preview" }))
    const paper = await screen.findByRole("article", {
      name: "Draft invoice preview",
    })
    expect(within(paper).getByText("Maya Stores")).toBeInTheDocument()
    expect(within(paper).getByText("Phone 15")).toBeInTheDocument()
  })

  it("reviews a conflicting save and keeps local edits on the newer version", async () => {
    let gets = 0
    const puts: { expected_version: number; content: InvoiceDraftContent }[] =
      []
    stubApi((call) => {
      if (!call.url.includes("/api/invoice-drafts/draft-1")) return undefined
      if (call.method === "PUT") {
        puts.push(call.body as (typeof puts)[number])
        return puts.length === 1
          ? apiError("invoice_draft_changed", 409, "invoice draft changed")
          : json({ ...cableDraft(4), version: 4 })
      }
      gets += 1
      return json(gets > 1 ? cableDraft(3) : cableDraft(2))
    })
    const user = userEvent.setup()
    renderInvoices("/invoices/drafts/draft-1")
    const memo = await screen.findByLabelText("Internal memo")
    expect(memo).toHaveValue("Theirs")
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    await user.type(memo, " mine")
    await waitFor(() => expect(autosaveStatus()).toBe("conflict"))
    expect(puts[0].expected_version).toBe(2)
    expect(saveButton()).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Review" }))
    const dialog = await screen.findByRole("dialog", {
      name: "This draft changed elsewhere",
    })
    await user.click(
      within(dialog).getByRole("button", { name: "Reload and keep my edits" })
    )
    await waitFor(() => expect(puts).toHaveLength(2))
    expect(puts[1]).toMatchObject({
      expected_version: 3,
      content: { memo: "Theirs mine" },
    })
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
  })

  it("offers the shortcuts help only where the header has room for it", async () => {
    const help = () =>
      screen.queryByRole("button", { name: "Keyboard shortcuts" })
    vi.stubGlobal("innerWidth", 1279)
    // The wide layout's resizable panes measure themselves.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    stubApi(() => undefined)
    renderInvoices("/invoices/new")
    expect(await screen.findByRole("banner")).toBeInTheDocument()
    expect(help()).toBeNull()
    act(() => {
      vi.stubGlobal("innerWidth", 1280)
      window.dispatchEvent(new Event("resize"))
    })
    expect(help()).toBeInTheDocument()
  })

  it("shows a closed draft with a link to its invoice, also when a save finds it closed", async () => {
    stubApi((call) =>
      call.url.includes("/api/invoice-drafts/draft-1")
        ? json({
            ...cableDraft(5),
            status: "consumed",
            consumed_document_id: "sale-9",
            consumed_document_number: "SI-9",
          })
        : undefined
    )
    renderInvoices("/invoices/drafts/draft-1")
    expect(
      await screen.findByText("This draft was already saved as an invoice")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "View invoice SI-9" })
    ).toHaveAttribute("href", "/documents/sale-9")
    cleanup()
    vi.unstubAllGlobals()

    let gets = 0
    stubApi((call) => {
      if (!call.url.includes("/api/invoice-drafts/draft-1")) return undefined
      if (call.method === "PUT")
        return apiError("invoice_draft_closed", 409, "invoice draft closed")
      gets += 1
      return json(
        gets === 1
          ? cableDraft(2)
          : {
              ...cableDraft(3),
              status: "consumed",
              consumed_document_id: "sale-10",
              consumed_document_number: "SI-10",
            }
      )
    })
    const user = userEvent.setup()
    renderInvoices("/invoices/drafts/draft-1")
    await user.type(await screen.findByLabelText("Internal memo"), "!")
    expect(
      await screen.findByText("This draft was already saved as an invoice")
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("link", { name: "View invoice SI-10" })
    ).toHaveAttribute("href", "/documents/sale-10")
  })

  it("saves the invoice in one sheet on the automatic period and resends an unconfirmed save unchanged", async () => {
    let openPeriods = [october]
    let attempts = 0
    const calls = stubApi((call) => {
      if (call.url.endsWith("/api/periods/open")) return json(openPeriods)
      if (call.url.includes("/api/invoice-drafts/draft-1"))
        return json(cableDraft(4))
      if (call.url.endsWith("/api/sales") && call.method === "POST") {
        attempts += 1
        if (attempts === 1) throw new TypeError("network down")
        return json(
          { id: "sale-77", doc_number: "SI-77", party_id: "customer-1" },
          201
        )
      }
      return undefined
    })
    const user = userEvent.setup()
    const { router, queryClient } = renderInvoices("/invoices/drafts/draft-1")
    await screen.findByLabelText("Internal memo")
    const sheet = await openSaveSheet(user)
    expect(within(sheet).getByText("Amount due")).toBeInTheDocument()
    expect(within(sheet).getByText("Today")).toBeInTheDocument()

    // Two open periods hold the date: the automatic choice clears, never guesses.
    openPeriods = [
      october,
      { ...october, id: "replacement", name: "Replacement October" },
    ]
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: keys.openPeriods })
    })
    expect(
      await within(sheet).findByRole("combobox", { name: "Accounting period" })
    ).toBeInTheDocument()
    openPeriods = [october]
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: keys.openPeriods })
    })
    await waitFor(() =>
      expect(
        within(sheet).queryByRole("combobox", { name: "Accounting period" })
      ).not.toBeInTheDocument()
    )
    expect(salePosts(calls)).toHaveLength(0)

    await user.type(within(sheet).getByLabelText("On account QAR"), "24.00")
    await submitSheet(user, sheet)
    expect(
      await within(sheet).findByText(/We couldn't confirm this was saved/)
    ).toBeInTheDocument()
    expect(hasRetainedPosting()).toBe(true)
    await user.click(within(sheet).getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ invoice: "sale-77" })
    )
    expect(await screen.findByText("Invoices register")).toBeInTheDocument()
    const sales = salePosts(calls)
    expect(sales).toHaveLength(2)
    expect(sales[1].body).toEqual(sales[0].body)
    expect(sales[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "period-1",
      party_id: "customer-1",
      memo: "Theirs",
      discount_amount: "0.00",
      warranty_policy_id: null,
      promotion_preview_token: "promo-token",
      customer_reference: "PO-77",
      customer_notes: "Gate 2",
      draft_id: "draft-1",
      draft_version: 4,
      lines: [
        {
          kind: "accessory",
          variant_id: "variant-cable",
          quantity: "2",
          unit_price: "12.00",
        },
      ],
      settlements: [{ method: "on_account", amount: "24.00" }],
    })
  })

  it("reviews a draft saved elsewhere during posting and posts on the newer version", async () => {
    const store = draftStore(cableDraft(4))
    let sales = 0
    const calls = stubApi((call) => {
      if (call.url.endsWith("/api/sales") && call.method === "POST") {
        sales += 1
        if (sales === 1) {
          // Another user saves version 6 while this sheet is open on 5.
          const current = store.current as InvoiceDraftView
          store.handle({
            method: "PUT",
            url: "/api/invoice-drafts/draft-1",
            body: {
              expected_version: current.version,
              content: { ...current.content, customer_notes: "Gate 3" },
            },
          })
          return apiError("invoice_draft_changed", 409, "invoice draft changed")
        }
        return json(
          { id: "sale-79", doc_number: "SI-79", party_id: "customer-1" },
          201
        )
      }
      return store.handle(call)
    })
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices/drafts/draft-1")
    await user.type(await screen.findByLabelText("Internal memo"), " mine")
    await waitFor(() => expect(store.current?.version).toBe(5))
    const sheet = await openSheetOnAccount(user, "24.00")
    await submitSheet(user, sheet)

    // The sheet closes into the conflict review; local edits are kept.
    const dialog = await screen.findByRole("dialog", {
      name: "This draft changed elsewhere",
    })
    expect(
      screen.queryByRole("dialog", { name: "Save invoice" })
    ).not.toBeInTheDocument()
    expect(autosaveStatus()).toBe("conflict")
    expect(
      screen.getAllByRole("button", { name: "Save invoice", hidden: true })[0]
    ).toBeDisabled()
    expect(screen.getByLabelText("Internal memo")).toHaveValue("Theirs mine")
    await user.click(
      within(dialog).getByRole("button", { name: "Reload and keep my edits" })
    )
    await waitFor(() => expect(store.current?.version).toBe(7))
    expect(draftWrites(calls, "PUT").at(-1)?.body).toMatchObject({
      expected_version: 6,
      content: { memo: "Theirs mine", customer_notes: "Gate 2" },
    })

    // Saving again links the newer version.
    // The rejected save kept its chosen period, so it stays on show.
    const again = await openSaveSheet(user, false)
    const onAccount = within(again).getByLabelText("On account QAR")
    if (!(onAccount as HTMLInputElement).value)
      await user.type(onAccount, "24.00")
    await submitSheet(user, again)
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ invoice: "sale-79" })
    )
    expect(salePosts(calls).map((call) => call.body)).toMatchObject([
      { draft_id: "draft-1", draft_version: 5 },
      { draft_id: "draft-1", draft_version: 7, memo: "Theirs mine" },
    ])
  })

  it("keeps reloaded lines that need attention from being saved until they are fixed", async () => {
    const pack = (
      id: string,
      name: string,
      symbol: string,
      active: boolean
    ) => ({
      id,
      pack_key: id,
      version: 1,
      variant_id: "variant-cable",
      name,
      symbol,
      stock_numerator: "10",
      stock_denominator: "1",
      is_active: active,
      superseded_by_id: null,
    })
    const store = draftStore(
      draftView({
        version: 2,
        party_id: "customer-1",
        content: {
          party_id: "customer-1",
          lines: [
            { ...cableLine, unit_price: "90.00", pack_version_id: "pack-old" },
          ],
        },
      })
    )
    stubApi((call) => {
      if (call.url.endsWith("/api/catalog/unit-profiles"))
        return json([
          {
            variant_id: "variant-cable",
            tracking_mode: "quantity",
            base_unit_id: "unit-each",
            base_unit_name: "Piece",
            base_unit_symbol: "pc",
            stock_precision_class: "whole",
            configuration_version: 1,
            status: "configured",
            packs: [
              pack("pack-old", "Old box", "box", false),
              pack("pack-new", "Carton", "ctn", true),
            ],
          },
        ])
      return store.handle(call)
    })
    const user = userEvent.setup()
    renderInvoices("/invoices/drafts/draft-1")
    expect(
      await screen.findByText(
        "This unit is no longer available. Choose another unit."
      )
    ).toBeInTheDocument()

    // The base unit: its saved customer price is read and the line is ready.
    await user.click(await screen.findByRole("combobox", { name: "Unit" }))
    await user.click(await screen.findByRole("option", { name: "pc" }))
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "Unit price (QAR)" })
      ).toHaveValue("12.00")
    )
    await waitFor(() =>
      expect(store.current?.content.lines?.[0]).toMatchObject({
        pack_version_id: null,
        unit_price: "12.00",
      })
    )
    await waitFor(() => expect(saveButton()).toBeEnabled())

    // An active pack: only its price is still needed.
    await user.click(screen.getByRole("combobox", { name: "Unit" }))
    await user.click(
      await screen.findByRole("option", { name: "Carton (ctn)" })
    )
    expect(
      await screen.findByText("Enter the price for this unit.")
    ).toBeInTheDocument()
    cleanup()
    vi.unstubAllGlobals()

    // A device sold since the draft was saved stays as a line to remove.
    stubApi((call) => {
      if (call.url.includes("/api/invoice-drafts/draft-1"))
        return json(
          draftView({
            version: 2,
            content: {
              lines: [
                {
                  client_line_id: "d1",
                  kind: "device",
                  device_id: "device-1",
                  unit_price: "1000.00",
                },
              ],
            },
          })
        )
      if (call.url.endsWith("/api/devices/device-1"))
        return json({ ...phone, status: "sold" })
      return undefined
    })
    renderInvoices("/invoices/drafts/draft-1")
    expect(
      await screen.findByText("This device is already sold. Remove the line.")
    ).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
    expect(saveButton()).toHaveAttribute(
      "title",
      "Fix the lines that need attention."
    )
  })

  it("starts a new invoice for a linked customer with default notes, without saving or asking before leaving", async () => {
    const store = draftStore()
    const calls = stubApi((call) =>
      call.url === "/api/settings"
        ? json({
            shop_name: "Kawave shop",
            tax_status: "not_configured",
            capabilities: { warranties: true },
            invoice_default_notes: "  Thank you for shopping with us.  ",
            payment_details_text: "QNB 1234",
          })
        : store.handle(call)
    )
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices/new?customer=customer-1")
    const customer = await screen.findByRole("combobox", { name: "Customer" })
    await waitFor(() => expect(customer).toHaveValue("Maya Stores"))
    expect(
      screen.getByRole("heading", { level: 3, name: "No items yet" })
    ).toBeInTheDocument()
    const details = await screen.findByRole("region", {
      name: "Customer details",
    })
    expect(within(details).getByText("Maya Haddad")).toBeInTheDocument()
    expect(within(details).getByText(/Shop 4, Salwa Road/)).toBeInTheDocument()
    expect(within(details).getByText("+974 5555 1234")).toBeInTheDocument()
    expect(within(details).queryByText("Email")).toBeNull()
    expect(
      within(details).getByRole("link", { name: /customer$/ })
    ).toHaveAttribute("href", "/customers?customer=customer-1")
    // The prefilled default prints, so More details opens on it.
    expect(
      await screen.findByRole("button", { name: "More details" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(await screen.findByLabelText("Notes shown to customer")).toHaveValue(
      "Thank you for shopping with us."
    )

    // A customer alone is worth previewing: the paper shows their contact.
    await user.click(screen.getByRole("tab", { name: "Preview" }))
    const paper = await screen.findByRole("article", {
      name: "Draft invoice preview",
    })
    expect(within(paper).getByText("Maya Stores")).toBeInTheDocument()
    expect(
      within(paper).getByText("Contact person: Maya Haddad")
    ).toBeInTheDocument()
    expect(
      within(paper).getByText("Thank you for shopping with us.")
    ).toBeInTheDocument()
    expect(
      within(paper).getByRole("region", { name: "Payment details" })
    ).toHaveTextContent("QNB 1234")
    await user.click(screen.getByRole("tab", { name: "Edit" }))

    // The link and the prefill are not edits: leaving asks and saves nothing.
    await router.navigate({ to: "/invoices" })
    expect(await screen.findByText("Invoices register")).toBeInTheDocument()
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull()
    expect(draftWrites(calls, "POST")).toHaveLength(0)

    await router.navigate({
      to: "/invoices/new",
      search: { customer: "customer-1" },
    })
    const notes = await screen.findByLabelText("Notes shown to customer")
    await user.clear(notes)
    await user.type(notes, "Gate 2 delivery")
    await scan(user, "CABLE-BAR")
    await waitFor(() => expect(draftWrites(calls, "POST")).toHaveLength(1))
    expect(draftWrites(calls, "POST")[0].body).toMatchObject({
      content: {
        party_id: "customer-1",
        customer_notes: "Gate 2 delivery",
        lines: [{ variant_id: "variant-cable", unit_price: "12.00" }],
      },
    })
  })
})

describe("InvoiceEditorPage payment terms (0081)", () => {
  it("shows the customer's terms, saves a change to days or a specific date and hides terms on a walk-in invoice", async () => {
    const store = draftStore(cableDraft(4))
    const calls = stubApi((call) => store.handle(call))
    const user = userEvent.setup()
    renderInvoices("/invoices/drafts/draft-1")
    await screen.findByLabelText("Internal memo")
    await waitFor(() => termsField())
    expect(
      termsField().getByText("Due 7 Nov 2026 · 30-day terms (customer terms)")
    ).toBeInTheDocument()
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))

    await user.click(termsField().getByRole("button", { name: "Change" }))
    await user.click(screen.getByRole("button", { name: "Terms in days" }))
    const days = screen.getByLabelText("Days after the invoice date")
    await user.type(days, "4000")
    expect(
      termsField().getByText("Enter whole days from 0 to 3650.")
    ).toBeInTheDocument()
    expect(days).toHaveAttribute("aria-invalid", "true")
    expect(saveButton()).toBeDisabled()
    expect(saveButton()).toHaveAttribute("title", "Fix the payment terms.")

    await user.clear(days)
    await user.type(days, "45")
    expect(
      termsField().getByText(
        "Due 22 Nov 2026 · 45-day terms (changed for this invoice)"
      )
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(lastDraftContent(calls)).toMatchObject({ payment_terms_days: 45 })
    )
    expect(lastDraftContent(calls)).not.toHaveProperty("due_on")

    await user.click(screen.getByRole("button", { name: "Specific date" }))
    // Switching modes clears the days override and autosaves. Let that render
    // settle before holding calendar nodes that the save would otherwise replace.
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    // Under load the trigger can render late or be replaced by a re-render, so
    // wait on what the person would see: a usable trigger, then an open one,
    // then the calendar itself (on the shared async timeout, not a fixed one).
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Due date" })).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Due date" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Due date" })).toHaveAttribute(
        "aria-expanded",
        "true"
      )
    )
    // The calendar opens on the invoice date's month; earlier days are disabled.
    const calendar = await screen.findByRole("grid")
    expect(
      within(calendar).getByRole("button", { name: /October 7(th)?, 2026/ })
    ).toBeDisabled()
    await user.click(
      await within(calendar).findByRole("button", {
        name: /October 20(th)?, 2026/,
      })
    )
    expect(
      await termsField().findByText(
        "Due 20 Oct 2026 · 12-day terms (changed for this invoice)"
      )
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(lastDraftContent(calls)).toMatchObject({ due_on: "2026-10-20" })
    )
    expect(lastDraftContent(calls)).not.toHaveProperty("payment_terms_days")

    // Back to the customer's terms: no override is saved.
    await user.click(screen.getByRole("button", { name: "Customer terms" }))
    await waitFor(() => {
      const content = lastDraftContent(calls)
      expect(content).not.toHaveProperty("due_on")
      expect(content).not.toHaveProperty("payment_terms_days")
    })
    cleanup()
    vi.unstubAllGlobals()

    // A walk-in invoice has no payment terms.
    stubApi((call) =>
      call.url.includes("/api/invoice-drafts/draft-1")
        ? json(
            draftView({
              version: 2,
              content: {
                lines: [
                  {
                    client_line_id: "s1",
                    kind: "service",
                    service_id: "service-repair",
                    unit_price: "50.00",
                  },
                ],
              },
            })
          )
        : undefined
    )
    renderInvoices("/invoices/drafts/draft-1")
    await screen.findByRole("button", { name: "More details" })
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    expect(
      document.querySelector('[data-slot="invoice-terms"]')
    ).not.toBeInTheDocument()
    // A long flow (two renders, several autosaves and a calendar), so it gets
    // room beyond the 30 s default when the full suite runs under load.
  }, 60_000)

  it("keeps a due-date selection when an outstanding autosave finishes during the click", async () => {
    const store = draftStore(cableDraft(4))
    let finishSave: (() => void) | undefined
    const calls = stubApi((call) => {
      const response = store.handle(call)
      if (call.method === "PUT" && !finishSave && response) {
        return new Promise<Response>((resolve) => {
          finishSave = () => resolve(response)
        })
      }
      return response
    })
    const user = userEvent.setup()
    renderInvoices("/invoices/drafts/draft-1")
    await screen.findByLabelText("Internal memo")
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
    await waitFor(() => termsField())
    await user.click(termsField().getByRole("button", { name: "Change" }))
    await user.click(screen.getByRole("button", { name: "Terms in days" }))
    await user.type(screen.getByLabelText("Days after the invoice date"), "45")
    await waitFor(() =>
      expect(lastDraftContent(calls)).toMatchObject({ payment_terms_days: 45 })
    )
    expect(autosaveStatus()).toBe("saving")
    await user.click(screen.getByRole("button", { name: "Specific date" }))
    await user.click(screen.getByRole("button", { name: "Due date" }))
    const calendar = await screen.findByRole("grid")
    const day = within(calendar).getByRole("button", {
      name: /October 20(th)?, 2026/,
    })
    await user.pointer({ keys: "[MouseLeft>]", target: day })
    // Resolve the real save path at a controlled point in the pointer gesture.
    const completeSave = finishSave
    if (!completeSave) throw new Error("The delayed autosave was not started.")
    await act(async () => completeSave())
    const currentDay = screen.getByRole("button", {
      name: /October 20(th)?, 2026/,
    })
    await user.pointer({ keys: "[/MouseLeft]", target: currentDay })
    expect(
      await termsField().findByText(
        "Due 20 Oct 2026 · 12-day terms (changed for this invoice)"
      )
    ).toBeInTheDocument()
    expect(currentDay).toBe(day)
    await waitFor(() =>
      expect(lastDraftContent(calls)).toMatchObject({ due_on: "2026-10-20" })
    )
    expect(lastDraftContent(calls)).not.toHaveProperty("payment_terms_days")
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))
  })

  it("posts changed terms that follow a past date, and blocks a due date the date no longer fits", async () => {
    let draft = cableDraftWith({ payment_terms_days: 45 })
    const calls = stubApi((call) => {
      const backdating = stubBackdating(call)
      if (backdating) return backdating
      if (call.url.includes("/api/invoice-drafts/draft-1")) return json(draft)
      return postedSale(call)
    })
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices/drafts/draft-1")
    await screen.findByLabelText("Internal memo")
    await waitFor(() => termsField())
    expect(
      termsField().getByText(
        "Due 22 Nov 2026 · 45-day terms (changed for this invoice)"
      )
    ).toBeInTheDocument()
    const sheet = await openSheetOnAccount(user, "24.00")
    expect(
      within(sheet).getByText(
        "Due 22 Nov 2026 · 45-day terms (changed for this invoice)"
      )
    ).toBeInTheDocument()
    // Days-based terms follow the date chosen in the sheet.
    await pickSheetDate(user, sheet, "2026-10-05")
    expect(
      await within(sheet).findByText(
        "Due 19 Nov 2026 · 45-day terms (changed for this invoice)"
      )
    ).toBeInTheDocument()
    await user.type(
      within(sheet).getByLabelText("Reason for earlier date"),
      "Late entry"
    )
    await submitSheet(user, sheet)
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ invoice: "sale-81" })
    )
    expect(salePosts(calls)).toHaveLength(1)
    expect(salePosts(calls)[0].body).toMatchObject({
      payment_terms_days: 45,
      transaction_date: "2026-10-05",
      backdate_reason: "Late entry",
    })
    expect(salePosts(calls)[0].body).not.toHaveProperty("due_on")
    cleanup()

    // 3650 days after today (8 Oct 2026): valid for today, not a day earlier.
    draft = cableDraftWith({ due_on: "2036-10-05" })
    renderInvoices("/invoices/drafts/draft-1")
    await screen.findByLabelText("Internal memo")
    const blocked = await openSheetOnAccount(user, "24.00")
    await pickSheetDate(user, blocked, "2026-10-07")
    expect(
      await within(blocked).findByText(
        "The due date must be within 3650 days of the invoice date."
      )
    ).toBeInTheDocument()
    await user.type(
      within(blocked).getByLabelText("Reason for earlier date"),
      "Late entry"
    )
    await submitSheet(user, blocked)
    expect(salePosts(calls)).toHaveLength(1)
  })
})

describe("InvoiceEditorPage line discounts (0081)", () => {
  it("adds a percent or amount discount per line, nets totals, replaces promotions and reloads a saved percent", async () => {
    const store = draftStore(cableDraft(4))
    const calls = stubApi((call) => store.handle(call))
    const user = userEvent.setup()
    renderInvoices("/invoices/drafts/draft-1")
    await screen.findByLabelText("Internal memo")
    await waitFor(() => expect(autosaveStatus()).toBe("saved"))

    await user.click(
      screen.getByRole("button", { name: "Add discount to USB-C Cable" })
    )
    expect(screen.getByLabelText("Line discount (QAR)")).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Percent" }))
    await user.type(screen.getByLabelText("Line discount (%)"), "10")
    const table = screen.getByRole("table", { name: "Line items" })
    expect(within(table).getByText("QAR 21.60")).toBeInTheDocument()
    expect(within(table).getByText("−QAR 2.40 (10%)")).toBeInTheDocument()
    const totals = screen.getByRole("region", { name: "Document totals" })
    expect(within(totals).getByText("Line discounts")).toBeInTheDocument()
    expect(within(totals).getByText("QAR 2.40")).toBeInTheDocument()
    expect(within(totals).queryByText("Promotions")).not.toBeInTheDocument()
    expect(
      await screen.findByText(/Your discounts replace promotions/)
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(within(totals).getByText("QAR 21.60")).toBeInTheDocument()
    )
    await waitFor(() =>
      expect(lastDraftContent(calls)).toMatchObject({
        lines: [{ discount_percent: "10.00" }],
      })
    )
    const previews = calls.filter((call) =>
      call.url.includes("/api/promotions/preview")
    )
    expect(previews.at(-1)?.body).toMatchObject({
      lines: [{ item_id: "variant-cable", discount_percent: "10.00" }],
    })

    // The preview paper shows the line discount and the net amount.
    await user.click(screen.getByRole("tab", { name: "Preview" }))
    const paper = await screen.findByRole("article", {
      name: "Draft invoice preview",
    })
    expect(
      within(paper).getByText("Line discount −QAR 2.40 (10%)")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Edit" }))

    // Validation mirrors the server.
    await user.click(screen.getByRole("button", { name: "QAR" }))
    const amount = screen.getByLabelText("Line discount (QAR)")
    await user.clear(amount)
    await user.type(amount, "30")
    expect(
      screen.getByText(
        "The discount cannot be more than the line amount (QAR 24.00)."
      )
    ).toBeInTheDocument()
    expect(saveButton()).toHaveAttribute(
      "title",
      "Fix the lines that need attention."
    )
    await user.clear(amount)
    await user.type(amount, "4")
    await waitFor(() =>
      expect(lastDraftContent(calls)).toMatchObject({
        lines: [{ discount_amount: "4.00" }],
      })
    )
    expect(within(table).getByText("−QAR 4.00")).toBeInTheDocument()
    cleanup()
    vi.unstubAllGlobals()

    // A saved percent reloads into the line.
    stubApi((call) =>
      call.url.includes("/api/invoice-drafts/draft-1")
        ? json(
            cableDraftWith({
              lines: [{ ...cableLine, discount_percent: "12.50" }],
            })
          )
        : undefined
    )
    renderInvoices("/invoices/drafts/draft-1")
    expect(await screen.findByLabelText("Line discount (%)")).toHaveValue(
      "12.5"
    )
    expect(screen.getByRole("button", { name: "Percent" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByText("−QAR 3.00 (12.5%)")).toBeInTheDocument()
  })

  it("posts line discounts with the manual discount, no reason and no zero discounts", async () => {
    const calls = stubApi((call) => {
      if (call.url.includes("/api/invoice-drafts/draft-1"))
        return json(
          cableDraftWith({
            discount_amount: "1.00",
            manual_discount_reason: "Loyal customer",
            lines: [
              { ...cableLine, discount_amount: "4.00" },
              {
                client_line_id: "line-2",
                kind: "service",
                service_id: "service-repair",
                unit_price: "50.00",
                discount_amount: "0.00",
              },
            ],
          })
        )
      return postedSale(call)
    })
    const user = userEvent.setup()
    const { router } = renderInvoices("/invoices/drafts/draft-1")
    await screen.findByLabelText("Internal memo")
    // 24.00 + 50.00 − 4.00 line − 1.00 document discount.
    const totals = screen.getByRole("region", { name: "Document totals" })
    await waitFor(() =>
      expect(within(totals).getByText("QAR 69.00")).toBeInTheDocument()
    )
    expect(within(totals).getByText("Document discount")).toBeInTheDocument()
    // Line discounts replace promotions, so no replacement reason is asked.
    expect(
      screen.queryByLabelText("Promotion replacement reason")
    ).not.toBeInTheDocument()

    const sheet = await openSheetOnAccount(user, "69.00")
    await submitSheet(user, sheet)
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ invoice: "sale-81" })
    )
    const body = salePosts(calls)[0].body as {
      lines: Record<string, unknown>[]
    }
    expect(body).toMatchObject({
      discount_amount: "1.00",
      lines: [
        { kind: "accessory", discount_amount: "4.00" },
        { kind: "service", service_id: "service-repair" },
      ],
      settlements: [{ method: "on_account", amount: "69.00" }],
    })
    expect(body).not.toHaveProperty("manual_discount_reason")
    expect(body.lines[1]).not.toHaveProperty("discount_amount")
    expect(body.lines[1]).not.toHaveProperty("discount_percent")
  })
})

describe("InvoiceEditorPage more details", () => {
  it("opens for held values, never collapses under the cursor and opens when a save or posting rejection names a held field", async () => {
    // An empty draft stays collapsed; a typed value keeps it open.
    stubApi((call) => draftStore().handle(call))
    const user = userEvent.setup()
    renderInvoices("/invoices/new")
    let toggle = await screen.findByRole("button", { name: "More details" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByLabelText("Internal memo")).not.toBeInTheDocument()
    await user.click(toggle)
    await user.type(await screen.findByLabelText("Internal memo"), "Call!")
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    cleanup()
    vi.unstubAllGlobals()

    // A saved value opens it, and clearing the only value keeps it open.
    const memoOnly = bareDraft({ memo: "Call first" })
    stubApi((call) => {
      if (!call.url.includes("/api/invoice-drafts/draft-1")) return undefined
      if (call.method === "PUT") {
        const put = call.body as {
          expected_version: number
          content: InvoiceDraftContent
        }
        return json({
          ...memoOnly,
          version: put.expected_version + 1,
          content: put.content,
        })
      }
      return json(memoOnly)
    })
    renderInvoices("/invoices/drafts/draft-1")
    toggle = await screen.findByRole("button", { name: "More details" })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    await user.clear(screen.getByLabelText("Internal memo"))
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    cleanup()
    vi.unstubAllGlobals()

    // An autosave error naming a held field opens it.
    stubApi((call) => {
      if (!call.url.includes("/api/invoice-drafts/draft-1")) return undefined
      if (call.method === "PUT")
        return json(
          {
            error: {
              code: "invalid",
              message: "Reference too long",
              field_errors: { customer_reference: "Too long" },
            },
          },
          422
        )
      return json(bareDraft())
    })
    renderInvoices("/invoices/drafts/draft-1")
    toggle = await screen.findByRole("button", { name: "More details" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    await scan(user, "CABLE-BAR")
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "true"))
    expect(
      await screen.findByText("Latest changes not saved")
    ).toBeInTheDocument()
    cleanup()
    vi.unstubAllGlobals()

    // A posting rejection naming a held field closes the sheet and opens it.
    stubApi((call) => {
      if (call.url.includes("/api/invoice-drafts/draft-1"))
        return json(bareDraft())
      if (call.url.endsWith("/api/sales") && call.method === "POST")
        return json(
          {
            error: {
              code: "validation_failed",
              message: "Reference too long",
              field_errors: { customer_reference: "Too long" },
            },
          },
          400
        )
      return undefined
    })
    renderInvoices("/invoices/drafts/draft-1")
    toggle = await screen.findByRole("button", { name: "More details" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    const sheet = await openSheetOnAccount(user, "24.00")
    await submitSheet(user, sheet)
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Save invoice" })
      ).not.toBeInTheDocument()
    )
    expect(
      await screen.findByText("Could not save invoice")
    ).toBeInTheDocument()
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByLabelText("Customer reference")).toBeInTheDocument()
  })
})
