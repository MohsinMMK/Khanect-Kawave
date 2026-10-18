import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { keys } from "@/lib/query-keys"
import type { QuoteRevision } from "@/lib/quote-approval"
import type { AuthUser, SalesWorkItem } from "@/lib/types"
import {
  bodyOf,
  deferredResponse,
  json,
  page,
  plannedSale,
  renderQuotes,
  urlOf,
} from "./quotes-test-support"

const authMock = vi.hoisted(() => ({
  user: { id: "owner-1", username: "owner", role: "owner" } as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: authMock.user, isLoading: false, isError: false }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

afterEach(() => {
  authMock.user = { id: "owner-1", username: "owner", role: "owner" }
  vi.unstubAllGlobals()
})

const september = { id: "period-1", name: "September", starts_on: "2026-09-01" }

function salesOrder(overrides: Partial<SalesWorkItem> = {}): SalesWorkItem {
  return {
    ...plannedSale(),
    work_number: "SO-000001",
    kind: "sales_order",
    status: "accepted",
    version: 3,
    has_price_changes: false,
    ...overrides,
  }
}

function revision(state: QuoteRevision["state"] = "pending"): QuoteRevision {
  return {
    quote_id: "work-1",
    revision_id: "revision-1",
    revision_number: 1,
    version: 5,
    snapshot_hash: "a".repeat(64),
    expires_at: "2026-10-30T20:00:00Z",
    issued_at: "2026-10-01T10:00:00Z",
    state,
    non_reserving: true,
    render_document_sha256: "b".repeat(64),
    render_document: {} as QuoteRevision["render_document"],
    snapshot: {
      business: {
        display_name: "Recorded shop",
        legal_name: null,
        address: null,
        phone: null,
        email: null,
      },
      customer: {
        display_name: "Maya Stores",
        legal_name: null,
        address: null,
        phone: null,
        email: "maya@example.test",
      },
      quote_number: "QT-000001",
      currency: "QAR",
      tax_label: "Tax not applied",
      terms: "Delivery within 3 days",
      payment_terms_days: 30,
      customer_reference: "PO-77",
      lines: [
        {
          line_no: 1,
          description: "USB-C Cable",
          sku: "CABLE-1",
          quantity: "2.0000",
          unit_symbol: "pc",
          unit_price: "10.00",
          gross: "20.00",
          discount: "0.00",
          net: "20.00",
        },
      ],
      gross: "20.00",
      discount: "0.00",
      net: "20.00",
    },
  }
}

/** Fetch stub for one saved record plus optional extra handlers. */
function stubRecord(
  item: SalesWorkItem,
  extra: (
    url: string,
    init?: RequestInit
  ) => Response | Promise<Response> | null = () => null
) {
  const requests: { url: string; method: string; body: unknown }[] = []
  let itemReads = 0
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input)
      requests.push({ url, method: init?.method ?? "GET", body: bodyOf(init) })
      const handled = await extra(url, init)
      if (handled) return handled
      if (url.endsWith("/api/sales-work/work-1")) {
        itemReads += 1
        return json(item)
      }
      if (url.endsWith("/api/periods/open")) return json([september])
      if (url.endsWith("/api/sales-work/work-1/reservations")) return json([])
      return json([])
    })
  )
  return {
    requests,
    posts: () => requests.filter((request) => request.method === "POST"),
    itemReads: () => itemReads,
  }
}

async function openActionsItem(
  user: ReturnType<typeof userEvent.setup>,
  name: string | RegExp
) {
  await user.click(screen.getByRole("button", { name: "Actions" }))
  return screen.findByRole("menuitem", { name })
}

describe("Quote record page", () => {
  it("records legacy acceptance with the explicit refresh choice", async () => {
    const { posts } = stubRecord(plannedSale(), (url) =>
      url.endsWith("/accept")
        ? json({
            ...plannedSale(),
            status: "accepted",
            kind: "sales_order",
            version: 3,
          })
        : null
    )
    const { router } = renderQuotes("/quotes/work-1?done=issued")
    const user = userEvent.setup()
    expect(
      await screen.findByRole("heading", { name: "QT-000001" })
    ).toBeInTheDocument()
    expect(screen.getByText("Quote sent")).toBeInTheDocument()
    expect(
      screen.getByText(/does not reserve stock or move money/)
    ).toBeInTheDocument()
    expect(screen.getByText("Prices or stock changed")).toBeInTheDocument()
    expect(screen.getByText("Not a saved version")).toBeInTheDocument()
    await user.click(
      screen.getAllByRole("button", { name: "Mark as accepted" })[0]
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Mark as accepted",
    })
    await waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty("done")
    )
    expect(screen.queryByText("Quote sent")).not.toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("radio", { name: /Use current prices/ })
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Mark as accepted" })
    )
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0].body).toEqual({
      expected_version: 2,
      revalidation_token: "token-refresh",
      price_action: "refresh",
    })
  })

  it("shows promotion-adjusted amounts so the reviewed amount equals the accepted amount", async () => {
    const item = plannedSale()
    Object.assign(item, {
      total: "20.00",
      keep_preview: { gross: "20.00", discount: "2.00", net: "18.00" },
      refresh_preview: { gross: "24.00", discount: "2.40", net: "21.60" },
    })
    const { posts } = stubRecord(item, (url) =>
      url.endsWith("/accept")
        ? json({ ...item, status: "accepted", kind: "sales_order", version: 3 })
        : null
    )
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    await screen.findByRole("heading", { name: "QT-000001" })
    const summaryFacts = screen.getByRole("region", { name: "Quote summary" })
    expect(
      within(summaryFacts).getByText("Total", { selector: "dt" })
    ).toBeInTheDocument()
    expect(
      within(summaryFacts).queryByText("Captured total")
    ).not.toBeInTheDocument()
    await user.click(
      screen.getAllByRole("button", { name: "Mark as accepted" })[0]
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Mark as accepted",
    })
    const keep = within(dialog).getByRole("radio", {
      name: /Keep saved prices · QAR 18.00/,
    })
    expect(keep).toBeChecked()
    expect(
      within(dialog).getByRole("radio", {
        name: /Use current prices · QAR 21.60/,
      })
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole("radio", {
        name: /Use current prices · QAR 21.60.*discount QAR 2.40/,
      })
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Mark as accepted" })
    )
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0].body).toEqual({
      expected_version: 2,
      revalidation_token: "token-current",
      price_action: "keep",
    })
  })

  it("keeps acceptance away from a cashier with a visible reason", async () => {
    authMock.user = { id: "cashier-1", username: "cashier", role: "cashier" }
    stubRecord(plannedSale())
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    await screen.findByRole("heading", { name: "QT-000001" })
    expect(
      screen.queryByRole("button", { name: "Mark as accepted" })
    ).toBeNull()
    const item = await openActionsItem(user, /Mark as accepted/)
    expect(item).toHaveAttribute("aria-disabled", "true")
    expect(item).toHaveTextContent(
      "Owners and accountants mark quotes as accepted."
    )
  })

  it("blocks acceptance while live availability is false and offers refresh", async () => {
    const item = plannedSale()
    item.has_availability_changes = true
    item.lines[0].available = false
    item.lines[0].availability_reason = "Only 0.0000 available"
    const stub = stubRecord(item)
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    await screen.findByRole("heading", { name: "QT-000001" })
    expect(
      screen.getAllByRole("button", { name: "Mark as accepted" })[0]
    ).toBeDisabled()
    expect(
      screen.getByText(
        /Mark as accepted: Check current prices and stock first./
      )
    ).toBeInTheDocument()
    expect(stub.itemReads()).toBe(1)
    expect(screen.getByText("Only 0.0000 available")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Check current prices and stock" })
    )
    await waitFor(() => expect(stub.itemReads()).toBe(2))
  })

  it.each(["double click", "same-event burst"] as const)(
    "sends one acceptance for a %s and locks the page until the refresh settles",
    async (clickMode) => {
      const item = plannedSale()
      const response = deferredResponse()
      const refresh = deferredResponse()
      let reads = 0
      const accepts: unknown[] = []
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = urlOf(input)
          if (url.endsWith("/api/sales-work/work-1/accept")) {
            accepts.push(bodyOf(init))
            return response.promise
          }
          if (url.endsWith("/api/sales-work/work-1")) {
            reads += 1
            return reads > 1 ? refresh.promise : json(item)
          }
          return json([])
        })
      )
      renderQuotes("/quotes/work-1")
      const user = userEvent.setup()
      await screen.findByRole("heading", { name: "QT-000001" })
      await user.click(
        screen.getAllByRole("button", { name: "Mark as accepted" })[0]
      )
      const dialog = await screen.findByRole("dialog", {
        name: "Mark as accepted",
      })
      const confirm = within(dialog).getByRole("button", {
        name: "Mark as accepted",
      })
      if (clickMode === "double click") await user.dblClick(confirm)
      else
        act(() => {
          fireEvent.click(confirm)
          fireEvent.click(confirm)
        })
      await waitFor(() => expect(accepts).toHaveLength(1))
      expect(accepts[0]).toEqual({
        expected_version: 2,
        revalidation_token: "token-current",
        price_action: "keep",
      })
      response.resolve(
        json({ ...item, kind: "sales_order", status: "accepted", version: 3 })
      )
      await waitFor(() => expect(reads).toBe(2))
      expect(
        within(dialog).getByRole("button", { name: "Working…" })
      ).toBeDisabled()
      expect(
        screen.getByRole("link", { name: "Back to quotes", hidden: true })
      ).toHaveAttribute("aria-disabled", "true")
      await user.keyboard("{Escape}")
      expect(dialog).toBeInTheDocument()
      expect(accepts).toHaveLength(1)
      refresh.resolve(
        json({ ...item, kind: "sales_order", status: "accepted", version: 3 })
      )
      await waitFor(() =>
        expect(
          screen.getByRole("link", { name: "Back to quotes" })
        ).not.toHaveAttribute("aria-disabled")
      )
      expect(
        screen.getAllByRole("button", { name: "Convert to invoice" })[0]
      ).toBeEnabled()
    }
  )

  it("lets an owner hold order quantities in the Reserve stock sheet with Qatar expiry", async () => {
    const holds = [
      {
        id: "hold-1",
        work_item_id: "work-1",
        work_line_id: "line-1",
        variant_id: "variant-1",
        device_id: null,
        location_id: "loc-1",
        location_code: "MAIN",
        quantity: "1.0000",
        status: "active",
        expires_at: "2026-10-01T20:00:00Z",
        release_reason: "",
        created_at: "2026-09-20T10:00:00Z",
        updated_at: "2026-09-20T10:00:00Z",
      },
    ]
    const { posts } = stubRecord(
      salesOrder({ work_number: "SO-000009" }),
      (url) => (url.endsWith("/reservations") ? json(holds) : null)
    )
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    expect(
      await screen.findByText("Reserved stock (optional)")
    ).toBeInTheDocument()
    expect(
      await screen.findByText("USB-C Cable · 1.0000 units")
    ).toBeInTheDocument()
    // 2026-10-01T20:00Z renders as 23:00 Qatar time.
    expect(screen.getByText(/expires .* \(Qatar time\)/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Reserve stock…" }))
    const sheet = await screen.findByRole("dialog", { name: "Reserve stock" })
    await user.type(
      within(sheet).getByLabelText(/USB-C Cable · remaining/),
      "1"
    )
    // Wall time entered as Asia/Qatar: 23:00 Qatar submits 20:00Z.
    await user.type(
      within(sheet).getByLabelText(/Expiry \(optional, Qatar time\)/),
      "2026-10-01T23:00"
    )
    await user.click(within(sheet).getByRole("button", { name: "Reserve" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    const body = posts()[0].body as { lines: unknown[]; expires_at: string }
    expect(body.lines).toEqual([{ work_line_id: "line-1", quantity: "1" }])
    expect(body.expires_at).toBe("2026-10-01T20:00:00.000Z")
  })

  it("keeps reservation actions away from a cashier", async () => {
    authMock.user = { id: "cashier-1", username: "cashier", role: "cashier" }
    stubRecord(salesOrder({ work_number: "SO-000010" }))
    renderQuotes("/quotes/work-1")
    expect(
      await screen.findByText("Reserved stock (optional)")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Reserve stock…" })).toBeNull()
    expect(screen.getByText(/Only owners and accountants/)).toBeInTheDocument()
  })

  it("shows the record's activity newest first with a link to the converted invoice", async () => {
    stubRecord(salesOrder({ work_number: "SO-000011" }), (url) =>
      url.endsWith("/api/sales-work/work-1/activity")
        ? json([
            {
              at: "2026-10-01T09:00:00Z",
              kind: "created",
              label: "Created",
              actor_name: "Sara",
            },
            {
              at: "2026-10-02T09:00:00Z",
              kind: "accepted",
              label: "Accepted by customer",
            },
            {
              at: "2026-10-03T09:00:00Z",
              kind: "converted",
              label: "Converted to invoice",
              detail: "KW-SI-000042",
              document_id: "sale-42",
            },
          ])
        : null
    )
    renderQuotes("/quotes/work-1")
    const list = await screen.findByRole("list", { name: "Latest activity" })
    const items = within(list).getAllByRole("listitem")
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("Converted to invoice"),
      expect.stringContaining("Accepted by customer"),
      expect.stringContaining("Created"),
    ])
    expect(
      within(items[0]).getByRole("link", { name: "Converted to invoice" })
    ).toHaveAttribute("href", "/documents/sale-42")
    expect(items[2]).toHaveTextContent("Sara")
  })

  it("permits a zero-cent conversion review with no settlement", async () => {
    const item = salesOrder({ total: "0.01" })
    Object.assign(item.lines[0], {
      kind: "service",
      variant_id: null,
      service_id: "service-1",
      item_name: "Tiny service",
      sku: null,
      quantity: "1.0000",
      remaining_quantity: "1.0000",
      unit_price: "0.01",
      line_amount: "0.01",
      remaining_amount: "0.01",
      net_entitlement: "0.00",
      fulfilled_net_entitlement: "0.00",
      remaining_net_entitlement: "0.00",
      fulfillment_value_mode: "allocated_entitlement",
      current_unit_price: "0.01",
      price_changed: false,
    })
    stubRecord(item)
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    await screen.findByRole("heading", { name: "SO-000001" })
    await user.click(
      screen.getAllByRole("button", { name: "Convert to invoice" })[0]
    )
    const sheet = await screen.findByRole("dialog", {
      name: "Convert SO-000001 to invoice",
    })
    expect(within(sheet).getByLabelText(/Tiny service · up to/)).toHaveValue(
      "1.0000"
    )
    expect(
      within(sheet).getByText(
        "Net remaining: QAR 0.00 · already invoiced QAR 0.00"
      )
    ).toBeInTheDocument()
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    await user.click(
      within(sheet).getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    expect(within(sheet).getByText(/dated today in Qatar/)).toBeInTheDocument()
    expect(
      within(sheet).getByRole("button", { name: "Continue" })
    ).toBeEnabled()
  })

  it("uses the legacy per-movement value to invoice the remainder", async () => {
    const item = salesOrder({
      work_number: "SO-LEGACY-1",
      status: "partially_fulfilled",
      version: 4,
      total: "0.02",
    })
    Object.assign(item.lines[0], {
      kind: "service",
      variant_id: null,
      service_id: "service-1",
      item_name: "Legacy tiny service",
      sku: null,
      quantity: "1.8000",
      unit_price: "0.01",
      line_amount: "0.02",
      fulfilled_quantity: "1.0000",
      remaining_quantity: "0.8000",
      fulfilled_amount: "0.02",
      remaining_amount: "0.01",
      fulfillment_value_mode: "legacy_per_movement",
      current_unit_price: "0.01",
      price_changed: false,
    })
    stubRecord(item)
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    await screen.findByRole("heading", { name: "SO-LEGACY-1" })
    await user.click(
      screen.getAllByRole("button", { name: "Invoice remaining" })[0]
    )
    const sheet = await screen.findByRole("dialog", {
      name: "Invoice remaining · SO-LEGACY-1",
    })
    expect(
      within(sheet).getByText(
        /Older order: amounts are rounded for each delivery/
      )
    ).toBeInTheDocument()
    expect(within(sheet).getByText(/Invoice total/)).toHaveTextContent(
      "QAR 0.01"
    )
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    await user.click(
      within(sheet).getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.type(within(sheet).getByLabelText("On account QAR"), "0.01")
    expect(
      within(sheet).getByRole("button", { name: "Continue" })
    ).toBeEnabled()
  })

  it("locks conversion while posting and keeps every entry after a rejection", async () => {
    const item = salesOrder({
      status: "partially_fulfilled",
      version: 4,
      fulfillments: [
        {
          id: "fulfillment-previous",
          document_id: "invoice-original",
          document_number: "INV-000001",
          total: "10.00",
          posted_at: "2026-09-20T10:05:00Z",
        },
      ],
    })
    const response = deferredResponse()
    const { posts } = stubRecord(item, (url, init) =>
      init?.method === "POST" && url.endsWith("/fulfillments")
        ? response.promise
        : null
    )
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    await screen.findByRole("heading", { name: "SO-000001" })
    expect(screen.getByRole("link", { name: /INV-000001/ })).toHaveAttribute(
      "href",
      "/documents/invoice-original"
    )
    await user.click(
      screen.getAllByRole("button", { name: "Invoice remaining" })[0]
    )
    const sheet = await screen.findByRole("dialog", {
      name: "Invoice remaining · SO-000001",
    })
    const quantity = within(sheet).getByLabelText(/USB-C Cable · up to/)
    await user.clear(quantity)
    await user.type(quantity, "1.0000")
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    await user.click(
      within(sheet).getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.type(within(sheet).getByLabelText("On account QAR"), "10.00")
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    expect(
      within(sheet).getByText("Ready to save QAR 10.00")
    ).toBeInTheDocument()
    await user.click(
      within(sheet).getByRole("button", { name: "Save invoice" })
    )
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]).toEqual({
      url: expect.stringMatching(/\/api\/sales-work\/work-1\/fulfillments$/),
      method: "POST",
      body: {
        idempotency_key: expect.any(String),
        expected_version: 4,
        period_id: "period-1",
        memo: "Sales order fulfillment",
        lines: [{ work_line_id: "line-1", quantity: "1.0000" }],
        settlements: [{ method: "on_account", amount: "10.00" }],
      },
    })
    for (const name of ["Back", "Close", /Saving…/]) {
      const button = within(sheet).getByRole("button", { name })
      expect(button).toBeDisabled()
      await user.click(button)
    }
    expect(posts()).toHaveLength(1)
    response.resolve(
      json(
        { error: { code: "conflict", message: "Order version changed" } },
        409
      )
    )
    expect(
      await within(sheet).findByText(/Order version changed/)
    ).toBeInTheDocument()
    expect(
      within(sheet).getByRole("button", { name: "Save invoice" })
    ).toBeEnabled()
    await user.click(within(sheet).getByRole("button", { name: "Back" }))
    expect(within(sheet).getByLabelText("On account QAR")).toHaveValue("10.00")
    expect(
      within(sheet).getByRole("combobox", { name: "Accounting period" })
    ).toHaveTextContent("September")
    await user.click(within(sheet).getByRole("button", { name: "Back" }))
    expect(within(sheet).getByLabelText(/USB-C Cable · up to/)).toHaveValue(
      "1.0000"
    )
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    await user.click(
      within(sheet).getByRole("button", { name: "Save invoice" })
    )
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(
      (posts()[1].body as { idempotency_key: string }).idempotency_key
    ).toBe((posts()[0].body as { idempotency_key: string }).idempotency_key)
  })

  it("shows the posted invoice as a terminal result", async () => {
    const item = salesOrder()
    stubRecord(item, (url, init) =>
      init?.method === "POST" && url.endsWith("/fulfillments")
        ? json({
            fulfillment_id: "f-1",
            document: { id: "doc-9", doc_number: "SI-9" },
            work_item: {
              ...item,
              status: "fulfilled",
              version: 4,
              lines: item.lines.map((line) => ({
                ...line,
                remaining_quantity: "0.0000",
              })),
            },
          })
        : null
    )
    const { router } = renderQuotes("/quotes/work-1?done=accepted")
    const user = userEvent.setup()
    await screen.findByRole("heading", { name: "SO-000001" })
    expect(screen.getByText("Order accepted")).toBeInTheDocument()
    await user.click(
      screen.getAllByRole("button", { name: "Convert to invoice" })[0]
    )
    const sheet = await screen.findByRole("dialog", {
      name: "Convert SO-000001 to invoice",
    })
    await waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty("done")
    )
    expect(screen.queryByText("Order accepted")).not.toBeInTheDocument()
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    await user.click(
      within(sheet).getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.type(within(sheet).getByLabelText("On account QAR"), "20.00")
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    await user.click(
      within(sheet).getByRole("button", { name: "Save invoice" })
    )
    const posted = await screen.findByRole("dialog", { name: "Invoice saved" })
    expect(within(posted).getByText("Invoice SI-9 saved")).toBeInTheDocument()
    expect(
      within(posted).getByText(
        "The invoice is saved. View it or return to the order."
      )
    ).toBeInTheDocument()
    expect(
      within(posted).queryByText(
        "Choose quantities and payment, then check them before saving."
      )
    ).not.toBeInTheDocument()
    await waitFor(() =>
      expect(
        within(posted).getByRole("heading", { name: "Invoice SI-9 saved" })
      ).toHaveFocus()
    )
    expect(
      within(posted).getByRole("link", { name: "View invoice SI-9" })
    ).toHaveAttribute("href", "/documents/doc-9")
    expect(within(posted).getByText(/fully invoiced/)).toBeInTheDocument()
  })

  describe("revision paths", () => {
    const detailedUser: AuthUser = {
      id: "owner-1",
      username: "owner",
      role: "owner",
      capabilities: [
        "sales_document_read",
        "sales_document_issue",
        "delivery_request",
        "document_export",
      ],
    }

    it("sends a pending detailed revision and shows its frozen paper", async () => {
      authMock.user = detailedUser
      stubRecord(plannedSale(), (url) =>
        url.endsWith("/quote-revision")
          ? json(revision())
          : url.includes("/deliveries")
            ? json([])
            : null
      )
      renderQuotes("/quotes/work-1")
      const user = userEvent.setup()
      expect(
        (
          await screen.findAllByRole("button", { name: "Send approval link" })
        )[0]
      ).toBeEnabled()
      const paper = screen.getByRole("article", {
        name: "Quote QT-000001 version 1",
      })
      expect(within(paper).getByText("Recorded shop")).toBeInTheDocument()
      expect(within(paper).getByText("PO-77")).toBeInTheDocument()
      expect(screen.queryByText("Not a saved version")).toBeNull()
      await user.click(screen.getByRole("button", { name: "Actions" }))
      for (const name of [
        "Mark as accepted",
        "Edit quote",
        "Download PDF…",
        "Reload",
        "Cancel quote",
      ])
        expect(
          await screen.findByRole("menuitem", { name })
        ).toBeInTheDocument()
      await user.keyboard("{Escape}")
      await user.click(
        screen.getAllByRole("button", { name: "Send approval link" })[0]
      )
      const dialog = await screen.findByRole("dialog", {
        name: "Send quote for approval",
      })
      expect(within(dialog).getByLabelText("Recipient email")).toHaveValue(
        "maya@example.test"
      )
      // The link expiry is entered and shown in Qatar time (UTC+3), whatever
      // the browser's timezone: 20:00 UTC is 23:00 in Qatar.
      expect(
        within(dialog).getByLabelText("Approval link expires (Qatar time)")
      ).toHaveValue("2026-10-30T23:00")
    })

    it("shows a customer decline and makes Revise the next action", async () => {
      authMock.user = detailedUser
      const declined: QuoteRevision = {
        ...revision("declined"),
        decline: {
          declined_at: "2026-10-05T07:15:00Z",
          reason: "Found a better price elsewhere",
          recipient_email: "maya@example.test",
        },
      }
      stubRecord(plannedSale(), (url) =>
        url.endsWith("/quote-revision")
          ? json(declined)
          : url.includes("/deliveries")
            ? json([])
            : null
      )
      const { router } = renderQuotes("/quotes/work-1?done=issued")
      const user = userEvent.setup()
      expect(
        await screen.findByText("Declined by customer")
      ).toBeInTheDocument()
      await waitFor(() =>
        expect(router.state.location.search).not.toHaveProperty("done")
      )
      expect(screen.queryByText("Quote sent")).not.toBeInTheDocument()
      expect(screen.getByText("Declined")).toBeInTheDocument()
      expect(
        screen.getByText("Found a better price elsewhere")
      ).toBeInTheDocument()
      expect(screen.getAllByText("maya@example.test").length).toBeGreaterThan(0)
      expect(screen.getByText(/5 Oct 2026, 10:15/)).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Send approval link" })
      ).toBeNull()
      await user.click(screen.getByRole("button", { name: "Actions" }))
      expect(
        screen.queryByRole("menuitem", { name: /Mark as accepted/ })
      ).toBeNull()
      await user.keyboard("{Escape}")
      await user.click(screen.getAllByRole("button", { name: "Edit quote" })[0])
      expect(
        await screen.findByRole("dialog", { name: "Edit quote" })
      ).toBeInTheDocument()
    })

    it("tells a cashier who can revise a declined quotation", async () => {
      authMock.user = {
        id: "cashier-1",
        username: "cashier",
        role: "cashier",
        capabilities: ["sales_document_read"],
      }
      stubRecord(plannedSale(), (url) =>
        url.endsWith("/quote-revision")
          ? json({
              ...revision("declined"),
              decline: {
                declined_at: "2026-10-05T07:15:00Z",
                reason: null,
                recipient_email: "maya@example.test",
              },
            })
          : null
      )
      renderQuotes("/quotes/work-1")
      const user = userEvent.setup()
      expect(await screen.findByText("No reason given")).toBeInTheDocument()
      expect(
        screen.getByText("An owner or accountant can edit this quote.")
      ).toBeInTheDocument()
      expect(screen.queryByRole("button", { name: "Edit quote" })).toBeNull()
      const item = await openActionsItem(user, /Edit quote/)
      expect(item).toHaveAttribute("aria-disabled", "true")
      expect(item).toHaveTextContent("Owners and accountants edit sent quotes.")
    })

    it("records detailed acceptance with a reason", async () => {
      authMock.user = {
        ...detailedUser,
        capabilities: ["sales_document_read", "sales_document_issue"],
      }
      const { posts } = stubRecord(plannedSale(), (url) =>
        url.endsWith("/quote-revision")
          ? json(revision())
          : url.endsWith("/quote-revisions/revision-1/accept")
            ? json({
                approval_id: "a-1",
                business_id: "b",
                quote_id: "work-1",
                revision_id: "revision-1",
                snapshot_hash: "a".repeat(64),
                accepted_version: 6,
                accepted_at: "2026-10-02T10:00:00Z",
                non_reserving: true,
              })
            : null
      )
      renderQuotes("/quotes/work-1")
      const user = userEvent.setup()
      await user.click(
        (await screen.findAllByRole("button", { name: "Mark as accepted" }))[0]
      )
      const dialog = await screen.findByRole("dialog", {
        name: "Mark as accepted",
      })
      await user.click(
        within(dialog).getByRole("button", { name: "Mark as accepted" })
      )
      expect(
        within(dialog).getByText("Enter the reason for this action.")
      ).toBeInTheDocument()
      await user.type(within(dialog).getByLabelText("Reason"), "Signed PO")
      await user.click(
        within(dialog).getByRole("button", { name: "Mark as accepted" })
      )
      await waitFor(() => expect(posts()).toHaveLength(1))
      expect(posts()[0].body).toEqual({
        idempotency_key: expect.any(String),
        expected_version: 5,
        revision_id: "revision-1",
        snapshot_hash: "a".repeat(64),
        reason: "Signed PO",
      })
    })

    it("falls back to legacy acceptance when the quotation has no frozen revision", async () => {
      authMock.user = detailedUser
      stubRecord(plannedSale(), (url) =>
        url.endsWith("/quote-revision")
          ? json({ error: { code: "not_found", message: "none" } }, 404)
          : null
      )
      renderQuotes("/quotes/work-1")
      expect(
        (await screen.findAllByRole("button", { name: "Mark as accepted" }))[0]
      ).toBeEnabled()
      expect(screen.getByText("Not a saved version")).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Send approval link" })
      ).toBeNull()
    })

    it("keeps the accepted revision paper on the resulting order and hides stale conditions once closed", async () => {
      authMock.user = detailedUser
      const fulfilled = salesOrder({
        status: "fulfilled",
        has_availability_changes: true,
      })
      fulfilled.lines[0].available = false
      fulfilled.lines[0].availability_reason = "Device is no longer available"
      fulfilled.lines[0].remaining_quantity = "0.0000"
      stubRecord(fulfilled, (url) =>
        url.endsWith("/quote-revision") ? json(revision("accepted")) : null
      )
      renderQuotes("/quotes/work-1")
      const user = userEvent.setup()
      expect(
        await screen.findByRole("article", {
          name: "Quote QT-000001 version 1",
        })
      ).toBeInTheDocument()
      expect(
        screen.queryByText("Prices or stock changed since then")
      ).toBeNull()
      expect(screen.queryByText("Device is no longer available")).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Convert to invoice" })
      ).toBeNull()
      expect(await openActionsItem(user, "Download PDF…")).not.toHaveAttribute(
        "aria-disabled"
      )
    })

    it("pauses issue and acceptance while the revision cannot be read", async () => {
      authMock.user = detailedUser
      stubRecord(plannedSale(), (url) =>
        url.endsWith("/quote-revision")
          ? json({ error: { code: "internal", message: "down" } }, 500)
          : null
      )
      renderQuotes("/quotes/work-1")
      expect(
        await screen.findByText("Quote could not be loaded — Reload")
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Mark as accepted" })
      ).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Send approval link" })
      ).toBeNull()
      expect(screen.getByRole("button", { name: "Reload" })).toBeEnabled()
    })

    it("marks a lapsed pending quote Expired and lists its details", async () => {
      authMock.user = detailedUser
      const item = plannedSale()
      item.created_at = "2026-09-20T08:00:00Z"
      item.memo = "Call before delivery"
      stubRecord(item, (url) =>
        url.endsWith("/quote-revision")
          ? json({ ...revision(), expires_at: "2026-10-02T20:00:00Z" })
          : url.includes("/deliveries")
            ? json([])
            : null
      )
      renderQuotes("/quotes/work-1")
      const summary = await screen.findByRole("region", {
        name: "Quote summary",
      })
      expect(await within(summary).findByText("Expired")).toBeInTheDocument()
      const details = screen
        .getByText("Created", { selector: "dt" })
        .closest("dl") as HTMLElement
      for (const label of [
        "Customer",
        "Type",
        "Created",
        "Valid until (Qatar time)",
        "Customer reference",
        "Terms",
        "Last change",
      ])
        expect(
          within(details).getByText(label, { selector: "dt" })
        ).toBeInTheDocument()
      // Created and Last change share the Qatar date-and-time format.
      expect(
        within(details).getByText("20 Sept 2026, 11:00")
      ).toBeInTheDocument()
      // The staff memo shows on the record, never on the customer's paper.
      expect(
        screen.getByRole("heading", { name: "Internal memo" })
      ).toBeInTheDocument()
      expect(screen.getByText("Call before delivery")).toBeInTheDocument()
    })

    it("leads the summary with status, total, next action and delivery state", async () => {
      authMock.user = detailedUser
      stubRecord(plannedSale(), (url) =>
        url.endsWith("/quote-revision")
          ? json(revision())
          : url.includes("/deliveries")
            ? json([])
            : null
      )
      renderQuotes("/quotes/work-1")
      const summary = await screen.findByRole("region", {
        name: "Quote summary",
      })
      const status = within(summary).getByText("Sent")
      const total = within(summary).getByText("Total", { selector: "dt" })
      const action = await within(summary).findByRole("button", {
        name: "Send approval link",
      })
      const delivery = await within(summary).findByRole("button", {
        name: "Email delivery history",
      })
      // The whole lead sits above the lines, history and frozen paper.
      const lines = screen.getByRole("heading", { name: "Lines" })
      const following = Node.DOCUMENT_POSITION_FOLLOWING
      for (const [first, second] of [
        [status, total],
        [total, action],
        [action, delivery],
        [delivery, lines],
      ] as const)
        expect(first.compareDocumentPosition(second) & following).toBe(
          following
        )
    })
  })

  it("keeps one primary action per breakpoint: phone bar plus desktop-only summary", async () => {
    stubRecord(plannedSale())
    renderQuotes("/quotes/work-1")
    await screen.findByRole("heading", { name: "QT-000001" })
    const primaries = screen.getAllByRole("button", {
      name: "Mark as accepted",
    })
    expect(primaries).toHaveLength(2)
    // jsdom never evaluates media queries, so actual visibility per
    // breakpoint cannot be asserted here: instead assert the complementary
    // layout classes that show exactly one copy in a real browser.
    expect(
      primaries.filter((button) => button.closest('[class*="md:hidden"]'))
    ).toHaveLength(1)
    expect(
      primaries.filter((button) => button.closest('[class*="hidden md:flex"]'))
    ).toHaveLength(1)
  })

  it("leads the summary column with the declined warning", async () => {
    authMock.user = {
      id: "owner-1",
      username: "owner",
      role: "owner",
      capabilities: ["sales_document_read"],
    }
    stubRecord(plannedSale(), (url) =>
      url.endsWith("/quote-revision")
        ? json({
            ...revision("declined"),
            decline: {
              declined_at: "2026-10-02T09:00:00Z",
              recipient_email: "maya@example.test",
              reason: "Too slow",
            },
          })
        : url.includes("/deliveries")
          ? json([])
          : null
    )
    renderQuotes("/quotes/work-1")
    const warning = await screen.findByText("Declined by customer")
    const summary = screen.getByRole("region", { name: "Quote summary" })
    expect(
      warning.compareDocumentPosition(summary) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })
})

describe("Quote record current status and plain facts", () => {
  it("shows a declined quote as Declined when a link opens the side panel", async () => {
    authMock.user = {
      id: "owner-1",
      username: "owner",
      role: "owner",
      capabilities: ["sales_document_read"],
    }
    // No register row holds the quote, so the panel reads its revision.
    stubRecord(plannedSale(), (url) =>
      url.endsWith("/quote-revision")
        ? json(revision("declined"))
        : url.includes("/api/sales-work/page")
          ? page([])
          : null
    )
    renderQuotes("/quotes?quote=work-1")
    const panel = await screen.findByRole("dialog", { name: "QT-000001" })
    expect(await within(panel).findByText("Declined")).toBeInTheDocument()
  })

  it("clears the issue banner when the status changes outside a staff action", async () => {
    const item = plannedSale()
    stubRecord(item)
    const { router, queryClient } = renderQuotes("/quotes/work-1?done=issued")
    await screen.findByText("Quote sent")
    await act(async () => {
      queryClient.setQueryData(keys.salesWorkItem(item.id), {
        ...item,
        status: "cancelled",
      })
    })
    await waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty("done")
    )
    expect(screen.queryByText("Quote sent")).not.toBeInTheDocument()
  })

  it("shows the last change in Qatar time and unpadded device quantities", async () => {
    const item = plannedSale()
    item.updated_at = "2026-10-09T22:32:29Z"
    item.lines[0] = {
      ...item.lines[0],
      kind: "device",
      quantity: "1.0000",
      remaining_quantity: "1.0000",
    }
    stubRecord(item)
    renderQuotes("/quotes/work-1")
    await screen.findByRole("heading", { name: "QT-000001" })
    expect(
      screen.getByText("Last change", { selector: "dt" })
    ).toBeInTheDocument()
    expect(screen.getByText("10 Oct 2026, 01:32")).toBeInTheDocument()
    expect(
      screen.queryByText("Version", { selector: "dt" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("region", { name: "Lines" })).toHaveTextContent(
      "1 pc remaining"
    )
    expect(screen.getByRole("region", { name: "Lines" })).not.toHaveTextContent(
      "1.0000"
    )
  })

  it("hides equal acceptance totals and keeps the captured-price command", async () => {
    const item = plannedSale()
    item.keep_preview = { gross: "24.00", discount: "0.00", net: "24.00" }
    item.refresh_preview = { gross: "24.00", discount: "0.00", net: "24.00" }
    const { posts } = stubRecord(item, (url) =>
      url.endsWith("/accept")
        ? json({ ...item, status: "accepted", version: 3 })
        : null
    )
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    await screen.findByRole("heading", { name: "QT-000001" })
    await user.click(
      screen.getAllByRole("button", { name: "Mark as accepted" })[0]
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Mark as accepted",
    })
    expect(within(dialog).queryByRole("radiogroup")).not.toBeInTheDocument()
    expect(within(dialog).getByText(/Total to accept/)).toHaveTextContent(
      "QAR 24.00"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Mark as accepted" })
    )
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0].body).toMatchObject({
      price_action: "keep",
      revalidation_token: "token-current",
    })
  })
})

it.each([
  { remaining: "1.0000", edited: false, shown: "1", total: "10.00" },
  { remaining: "1.0000", edited: true, shown: "2.5", total: "10.00" },
])(
  "keeps the device quantity as raw input and posts exactly what is shown ($shown)",
  async ({ remaining, edited, shown, total }) => {
    const item = salesOrder()
    item.lines[0] = {
      ...item.lines[0],
      kind: "device",
      device_id: "device-1",
      quantity: remaining,
      remaining_quantity: remaining,
      line_amount: "10.00",
    }
    item.total = item.lines[0].line_amount
    const { posts } = stubRecord(item, (url, init) =>
      init?.method === "POST" && url.endsWith("/fulfillments")
        ? json({
            fulfillment_id: "f-device",
            document: { id: "doc-device", doc_number: "SI-DEVICE" },
            work_item: { ...item, status: "fulfilled", version: 4 },
          })
        : null
    )
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    await screen.findByRole("heading", { name: "SO-000001" })
    await user.click(
      screen.getAllByRole("button", { name: "Convert to invoice" })[0]
    )
    const sheet = await screen.findByRole("dialog", {
      name: "Convert SO-000001 to invoice",
    })
    const quantity = within(sheet).getByLabelText(/USB-C Cable · up to/)
    expect(quantity).toHaveValue("1")
    if (edited) {
      await user.clear(quantity)
      await user.type(quantity, "2")
      expect(quantity).toHaveValue("2")
      await user.keyboard(".")
      expect(quantity).toHaveValue("2.")
      await user.keyboard("5")
      expect(quantity).toHaveValue("2.5")
      // Validation reads the same raw state that remains visible in the field.
      expect(
        within(sheet).getByText("Up to 1 remains on this order.")
      ).toBeInTheDocument()
      expect(
        within(sheet).getByRole("button", { name: "Continue" })
      ).toBeDisabled()
      expect(posts()).toHaveLength(0)
      return
    }
    expect(quantity).toHaveValue(shown)
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    await user.click(
      within(sheet).getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.type(within(sheet).getByLabelText("On account QAR"), total)
    await user.click(within(sheet).getByRole("button", { name: "Continue" }))
    expect(
      within(sheet).getByText(`USB-C Cable × ${shown}`)
    ).toBeInTheDocument()
    await user.click(
      within(sheet).getByRole("button", { name: "Save invoice" })
    )
    await screen.findByRole("dialog", { name: "Invoice saved" })
    expect(posts()[0].body).toMatchObject({
      lines: [{ work_line_id: "line-1", quantity: shown }],
    })
  }
)
