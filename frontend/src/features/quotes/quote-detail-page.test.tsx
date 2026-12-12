import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { keys } from "@/lib/query-keys"
import { pickCalendarDateTime, shownDateTime } from "@/test/calendar"
import type { QuoteRevision } from "@/lib/quote-approval"
import type { AuthUser, SalesWorkItem } from "@/lib/types"
import {
  bodyOf,
  deferredResponse,
  json,
  plannedSale,
  renderQuotes,
  urlOf,
} from "./quotes-test-support"

const authMock = vi.hoisted(() => ({
  user: { id: "owner-1", username: "owner", role: "owner" } as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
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

/** The page's ⋯ menu ("More for QT-000001"). */
const MORE_ACTIONS = /^More for \S+$/

/** The record's own details section (the page column shares its name). */
async function recordSection(name: string) {
  const regions = await screen.findAllByRole("region", { name })
  return regions.find((region) =>
    region.hasAttribute("aria-labelledby")
  ) as HTMLElement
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
    expect(screen.getByText("Prices or stock changed")).toBeInTheDocument()
    expect(screen.getAllByText(/^Not a saved version/)[0]).toBeInTheDocument()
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

  it("shows promotion-adjusted amounts to accept and hides the choice when totals are equal", async () => {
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
    // The total shows once, as a property of the page.
    expect((await screen.findAllByText("Total")).length).toBeGreaterThan(0)
    expect(screen.queryByText("Captured total")).not.toBeInTheDocument()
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
    cleanup()

    // Equal totals need no choice and keep the captured prices.
    const equal = plannedSale()
    equal.keep_preview = { gross: "24.00", discount: "0.00", net: "24.00" }
    equal.refresh_preview = { gross: "24.00", discount: "0.00", net: "24.00" }
    const { posts: equalPosts } = stubRecord(equal, (url) =>
      url.endsWith("/accept")
        ? json({ ...equal, status: "accepted", version: 3 })
        : null
    )
    renderQuotes("/quotes/work-1")
    await screen.findByRole("heading", { name: "QT-000001" })
    await user.click(
      screen.getAllByRole("button", { name: "Mark as accepted" })[0]
    )
    const equalDialog = await screen.findByRole("dialog", {
      name: "Mark as accepted",
    })
    expect(
      within(equalDialog).queryByRole("radiogroup")
    ).not.toBeInTheDocument()
    expect(within(equalDialog).getByText(/Total to accept/)).toHaveTextContent(
      "QAR 24.00"
    )
    await user.click(
      within(equalDialog).getByRole("button", { name: "Mark as accepted" })
    )
    await waitFor(() => expect(equalPosts()).toHaveLength(1))
    expect(equalPosts()[0].body).toMatchObject({
      price_action: "keep",
      revalidation_token: "token-current",
    })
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
    // Not yet available, the next step lists under More with its reason.
    expect(
      screen.queryByRole("button", { name: "Mark as accepted" })
    ).toBeNull()
    await user.click(screen.getByRole("button", { name: MORE_ACTIONS }))
    expect(
      await screen.findByRole("menuitem", { name: /^Mark as accepted/ })
    ).toHaveAttribute("aria-disabled", "true")
    expect(
      screen.getByText("Check current prices and stock first.")
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(stub.itemReads()).toBe(1)
    // A quotation's page lists its items under Details, beside the paper.
    expect(screen.getByText("Only 0.0000 available")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Check current prices and stock" })
    )
    await waitFor(() => expect(stub.itemReads()).toBe(2))
  })

  it("sends one acceptance for a click burst and locks the page until the refresh settles", async () => {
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
    const { router } = renderQuotes("/quotes/work-1")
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
    await user.keyboard("{Escape}")
    expect(dialog).toBeInTheDocument()
    expect(accepts).toHaveLength(1)
    refresh.resolve(
      json({ ...item, kind: "sales_order", status: "accepted", version: 3 })
    )
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Convert to invoice" })[0]
      ).toBeEnabled()
    )
    // Unlocked, Back returns to the register.
    await user.click(screen.getByRole("button", { name: "Back" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/quotes"))
  })

  it("lets an owner hold order quantities with Qatar expiry and keeps a cashier out", async () => {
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
    await user.click(await screen.findByRole("tab", { name: /^Items/ }))
    expect(
      await screen.findByText("Reserved stock (optional)")
    ).toBeInTheDocument()
    expect(
      await screen.findByText("USB-C Cable · 1.0000 units")
    ).toBeInTheDocument()
    // 2026-10-01T20:00Z renders as 23:00 in the shop's zone (Asia/Qatar).
    expect(screen.getByText(/expires 1 Oct 2026, 23:00/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Reserve stock…" }))
    const sheet = await screen.findByRole("dialog", { name: "Reserve stock" })
    await user.type(
      within(sheet).getByLabelText(/USB-C Cable · remaining/),
      "1"
    )
    // Wall time entered as Asia/Qatar: 23:00 Qatar submits 20:00Z.
    await pickCalendarDateTime(
      user,
      within(sheet).getByLabelText("Expiry (optional, shop time)"),
      "2026-10-01T23:00"
    )
    await user.click(within(sheet).getByRole("button", { name: "Reserve" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    const body = posts()[0].body as { lines: unknown[]; expires_at: string }
    expect(body.lines).toEqual([{ work_line_id: "line-1", quantity: "1" }])
    expect(body.expires_at).toBe("2026-10-01T20:00:00.000Z")
    cleanup()

    // A cashier sees the reserved stock but cannot change it.
    authMock.user = { id: "cashier-1", username: "cashier", role: "cashier" }
    stubRecord(salesOrder({ work_number: "SO-000010" }))
    renderQuotes("/quotes/work-1")
    await user.click(await screen.findByRole("tab", { name: /^Items/ }))
    expect(
      await screen.findByText("Reserved stock (optional)")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Reserve stock…" })).toBeNull()
    expect(screen.getByText(/Only owners and accountants/)).toBeInTheDocument()
  })

  it("extends a hold only with a new Qatar expiry and clears the date afterwards", async () => {
    const hold = {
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
    }
    const { posts } = stubRecord(salesOrder(), (url, init) => {
      if (init?.method === "POST" && url.endsWith("/extend"))
        return json({ ...hold, expires_at: "2026-10-02T20:00:00Z" })
      return url.endsWith("/reservations") ? json([hold]) : null
    })
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: /^Items/ }))
    await user.click(
      await screen.findByRole("button", { name: "Reserve stock…" })
    )
    const sheet = await screen.findByRole("dialog", { name: "Reserve stock" })
    await user.type(within(sheet).getByLabelText("Reason"), "Customer delayed")
    // A reason alone would clear the deadline on the server, so Extend waits
    // for the new date.
    const extend = await within(sheet).findByRole("button", { name: "Extend" })
    expect(extend).toBeDisabled()
    const expiry = within(sheet).getByLabelText("Expiry (optional, shop time)")
    await pickCalendarDateTime(user, expiry, "2026-10-02T23:00")
    expect(extend).toBeEnabled()
    await user.click(extend)
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]).toMatchObject({
      url: expect.stringMatching(/\/reservations\/hold-1\/extend$/),
      body: {
        reason: "Customer delayed",
        expires_at: "2026-10-02T20:00:00.000Z",
      },
    })
    await waitFor(() => expect(expiry).toHaveTextContent("No expiry"))
  })

  it("values the remainder by legacy movement or net entitlement, saves a zero total without payment and refreshes what the sale changed", async () => {
    const legacy = salesOrder({
      work_number: "SO-LEGACY-1",
      status: "partially_fulfilled",
      version: 4,
      total: "0.02",
    })
    Object.assign(legacy.lines[0], {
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
    stubRecord(legacy)
    renderQuotes("/quotes/work-1")
    const user = userEvent.setup()
    await screen.findByRole("heading", { name: "SO-LEGACY-1" })
    await user.click(
      screen.getAllByRole("button", { name: "Invoice remaining" })[0]
    )
    const legacySheet = await screen.findByRole("dialog", {
      name: "Invoice remaining",
    })
    expect(within(legacySheet).getByText(/^Total/)).toHaveTextContent(
      "QAR 0.01"
    )
    cleanup()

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
    const { posts } = stubRecord(item, (url, init) =>
      init?.method === "POST" && url.endsWith("/fulfillments")
        ? json({
            fulfillment_id: "f-zero",
            document: { id: "doc-zero", doc_number: "SI-0" },
            work_item: { ...item, status: "fulfilled", version: 4 },
          })
        : null
    )
    const { queryClient } = renderQuotes("/quotes/work-1")
    // A view outside the order (Home) that the posted sale changes.
    queryClient.setQueryData(keys.homeSummary, { sales_today: "0.00" })
    await screen.findByRole("heading", { name: "SO-000001" })
    await user.click(
      screen.getAllByRole("button", { name: "Convert to invoice" })[0]
    )
    const sheet = await screen.findByRole("dialog", {
      name: "Convert to invoice",
    })
    expect(within(sheet).getByLabelText(/Tiny service/)).toHaveValue("1.0000")
    expect(within(sheet).getByText(/^Total/)).toHaveTextContent("QAR 0.00")
    await user.click(
      within(sheet).getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.click(
      within(sheet).getByRole("button", { name: "Save invoice" })
    )
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0].body).toMatchObject({
      lines: [{ work_line_id: "line-1", quantity: "1.0000" }],
      settlements: [],
    })
    await waitFor(() =>
      expect(queryClient.getQueryState(keys.homeSummary)?.isInvalidated).toBe(
        true
      )
    )
  })

  it("keeps a device quantity raw, never posts on Enter, locks while posting and retries a rejection with the same key", async () => {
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
    item.lines[0] = {
      ...item.lines[0],
      kind: "device",
      device_id: "device-1",
      quantity: "1.0000",
      remaining_quantity: "1.0000",
      line_amount: "10.00",
    }
    const rejected = deferredResponse()
    let attempts = 0
    const { posts } = stubRecord(item, (url, init) => {
      if (init?.method !== "POST" || !url.endsWith("/fulfillments")) return null
      attempts += 1
      return attempts === 1
        ? rejected.promise
        : json({
            fulfillment_id: "f-device",
            document: { id: "doc-device", doc_number: "SI-DEVICE" },
            work_item: { ...item, status: "fulfilled", version: 5 },
          })
    })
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
      name: "Invoice remaining",
    })
    const quantity = within(sheet).getByLabelText(/USB-C Cable/)
    expect(quantity).toHaveValue("1")
    await user.clear(quantity)
    await user.type(quantity, "2.5")
    // Validation reads the same raw value that stays in the field.
    expect(quantity).toHaveValue("2.5")
    expect(
      within(sheet).getByText("Up to 1 remains on this order.")
    ).toBeInTheDocument()
    await user.clear(quantity)
    await user.type(quantity, "1")
    await user.click(
      within(sheet).getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: /September/ }))
    await user.type(within(sheet).getByLabelText("On account QAR"), "10.00")
    await user.type(quantity, "{Enter}")
    expect(posts()).toHaveLength(0)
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
        lines: [{ work_line_id: "line-1", quantity: "1" }],
        settlements: [{ method: "on_account", amount: "10.00" }],
      },
    })
    const saving = within(sheet).getByRole("button", { name: /Saving…/ })
    expect(saving).toBeDisabled()
    await user.click(saving)
    expect(posts()).toHaveLength(1)
    rejected.resolve(
      json(
        { error: { code: "conflict", message: "Order version changed" } },
        409
      )
    )
    expect(
      await within(sheet).findByText(/Order version changed/)
    ).toBeInTheDocument()
    expect(quantity).toHaveValue("1")
    expect(within(sheet).getByLabelText("On account QAR")).toHaveValue("10.00")
    expect(
      within(sheet).getByRole("combobox", { name: "Accounting period" })
    ).toHaveTextContent("September")
    await user.click(
      within(sheet).getByRole("button", { name: "Save invoice" })
    )
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(
      (posts()[1].body as { idempotency_key: string }).idempotency_key
    ).toBe((posts()[0].body as { idempotency_key: string }).idempotency_key)
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Invoice remaining" })
      ).not.toBeInTheDocument()
    )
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

    it("sends a pending detailed revision with its frozen paper and clears a stale issue banner", async () => {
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
      expect(screen.queryByText(/^Not a saved version/)).toBeNull()
      expect(screen.getByRole("button", { name: "Download PDF" })).toBeEnabled()
      await user.click(screen.getByRole("button", { name: MORE_ACTIONS }))
      for (const name of [
        "Mark as accepted",
        "Edit quote",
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
      // The link expiry is entered and shown in shop time (Asia/Qatar, UTC+3),
      // whatever the browser's timezone: 20:00 UTC is 23:00 in the shop.
      expect(
        within(dialog).getByLabelText("Link expires (shop time)")
      ).toHaveTextContent(shownDateTime("2026-10-30T23:00"))
      cleanup()
      authMock.user = { id: "owner-1", username: "owner", role: "owner" }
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

    it("shares a view link on WhatsApp, lists it with its channel and revokes it", async () => {
      authMock.user = detailedUser
      const shared = {
        id: "grant-2",
        quote_id: "work-1",
        revision_id: "revision-1",
        revision_number: 1,
        channel: "whatsapp",
        scope: "view",
        state: "active",
        recipient_email: null,
        created_at: "2026-10-02T09:00:00Z",
        expires_at: "2026-10-30T20:00:00Z",
        created_by_name: "Owner",
        revoked_at: null,
      }
      const emailed = {
        ...shared,
        id: "grant-1",
        channel: "email",
        scope: "approve",
        recipient_email: "maya@example.test",
        created_at: "2026-10-01T09:00:00Z",
      }
      let links: unknown[] = [emailed]
      // Still valid: the dialog refuses to share an expired quote.
      const valid = { ...revision(), expires_at: "2099-10-30T20:00:00Z" }
      const { posts } = stubRecord(plannedSale(), (url, init) => {
        if (url.endsWith("/quote-revision")) return json(valid)
        if (url.includes("/deliveries")) return json([])
        if (url.endsWith("/quote-links")) return json(links)
        if (url.endsWith("/share-links") && init?.method === "POST") {
          links = [shared, emailed]
          return json(
            {
              ...shared,
              url: "https://app.example/quotes/b/work-1#token=secret",
              replayed: false,
            },
            201
          )
        }
        if (url.endsWith("/quote-grants/grant-2/revoke"))
          return json({
            quote_id: "work-1",
            revision_id: "revision-1",
            version: 6,
            status: "issued",
          })
        return null
      })
      renderQuotes("/quotes/work-1")
      const user = userEvent.setup()
      await screen.findAllByRole("button", { name: "Send approval link" })
      await user.click(screen.getByRole("button", { name: MORE_ACTIONS }))
      await user.click(
        await screen.findByRole("menuitem", { name: "Share link…" })
      )
      const dialog = await screen.findByRole("dialog", { name: "Share quote" })
      expect(await within(dialog).findByText("Email")).toBeInTheDocument()
      // The emailed approval link is listed and can be revoked here too.
      expect(
        within(dialog).getByRole("button", {
          name: "Revoke link created 1 Oct 2026, 12:00",
        })
      ).toBeInTheDocument()
      await user.click(
        within(dialog).getByRole("button", { name: "Share on WhatsApp" })
      )
      expect(await within(dialog).findByLabelText("Quote link")).toHaveValue(
        "https://app.example/quotes/b/work-1#token=secret"
      )
      const share = posts().find((post) => post.url.endsWith("/share-links"))
      expect(share?.url).toBe(
        "/api/sales-work/work-1/quote-revisions/revision-1/share-links"
      )
      expect(share?.body).toEqual({
        idempotency_key: expect.any(String),
        expected_version: 5,
        snapshot_hash: "a".repeat(64),
        channel: "whatsapp",
        expires_at: "2099-10-30T20:00:00Z",
      })
      expect(
        within(dialog).getByRole("link", { name: /Share on WhatsApp/ })
      ).toHaveAttribute("href", expect.stringContaining("https://wa.me/"))
      expect(await within(dialog).findByText("WhatsApp")).toBeInTheDocument()
      await user.click(
        within(dialog).getByRole("button", {
          name: "Revoke link created 2 Oct 2026, 12:00",
        })
      )
      const confirm = await screen.findByRole("alertdialog", {
        name: "Revoke this link?",
      })
      await user.click(
        within(confirm).getByRole("button", { name: "Revoke link" })
      )
      await waitFor(() =>
        expect(
          posts().some((post) => post.url.endsWith("/grant-2/revoke"))
        ).toBe(true)
      )
      expect(
        posts().find((post) => post.url.endsWith("/grant-2/revoke"))?.body
      ).toEqual({
        idempotency_key: expect.any(String),
        expected_version: 5,
        revision_id: "revision-1",
        snapshot_hash: "a".repeat(64),
        reason: "Revoked by staff",
      })
    })

    it("shows a customer decline with Revise next, and a lapsed quote as Expired with its details", async () => {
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
      // The panel's status shows the decline; the details repeat it.
      expect(
        within(
          screen.getByRole("complementary", { name: "Quote details" })
        ).getAllByText("Declined").length
      ).toBeGreaterThan(0)
      expect(
        screen.getByText("Found a better price elsewhere")
      ).toBeInTheDocument()
      expect(screen.getAllByText("maya@example.test").length).toBeGreaterThan(0)
      expect(screen.getByText(/5 Oct 2026, 10:15/)).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Send approval link" })
      ).toBeNull()
      await user.click(screen.getByRole("button", { name: MORE_ACTIONS }))
      expect(
        screen.queryByRole("menuitem", { name: /Mark as accepted/ })
      ).toBeNull()
      await user.keyboard("{Escape}")
      await user.click(screen.getAllByRole("button", { name: "Edit quote" })[0])
      expect(
        await screen.findByRole("dialog", { name: "Edit quote" })
      ).toBeInTheDocument()
      cleanup()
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
      const details = await recordSection("Quote")
      // Status, type, dates and the customer are the page's properties;
      // the Quote section holds only what they do not carry.
      for (const label of ["Reference", "Terms", "Internal memo"])
        expect(
          await within(details).findByText(label, { selector: "dt span" })
        ).toBeInTheDocument()
      expect(
        within(details).queryByText("Created", { selector: "dt span" })
      ).toBeNull()
      // The staff memo shows on the record, never on the customer's paper.
      expect(
        within(details).getByText("Call before delivery")
      ).toBeInTheDocument()
    })

    it("lists versions, says when the customer viewed it, reads Remind after an email and marks it expired", async () => {
      authMock.user = detailedUser
      const valid = { ...revision(), expires_at: "2099-10-30T20:00:00Z" }
      const { posts } = stubRecord(plannedSale(), (url, init) => {
        if (url.endsWith("/quote-revision")) return json(valid)
        if (url.endsWith("/quote-revisions"))
          return json([
            {
              revision_number: 1,
              total: "20.00",
              issued_at: "2026-10-01T10:00:00Z",
              line_count: 1,
              line_summary: "1 item · USB-C Cable",
              state: "pending",
              view_count: 2,
            },
          ])
        if (url.endsWith("/activity"))
          return json([
            { at: "2026-10-01T10:00:00Z", kind: "emailed", label: "Emailed" },
            {
              at: "2026-10-02T10:00:00Z",
              kind: "public_link_viewed",
              label: "Viewed",
            },
          ])
        if (url.endsWith("/mark-expired") && init?.method === "POST")
          return json({})
        return null
      })
      renderQuotes("/quotes/work-1")
      const user = userEvent.setup()
      const panel = await screen.findByRole("complementary", {
        name: "Quote details",
      })
      expect(
        await within(panel).findByRole("button", { name: "Remind" })
      ).toBeEnabled()
      expect(
        await screen.findByText(
          /^Viewed by the customer .*Editing the quote makes a new version/
        )
      ).toBeInTheDocument()
      const versions = await within(panel).findByRole("region", {
        name: "Versions",
      })
      expect(within(versions).getByText("1 item · USB-C Cable")).toBeVisible()
      await user.click(
        within(panel).getByRole("button", { name: "Mark expired" })
      )
      const confirm = await screen.findByRole("alertdialog", {
        name: "Mark QT-000001 expired?",
      })
      await user.click(
        within(confirm).getByRole("button", { name: "Mark expired" })
      )
      await waitFor(() =>
        expect(
          posts().some((post) => post.url.endsWith("/work-1/mark-expired"))
        ).toBe(true)
      )
      // The version and revision on screen, so a newer one is never ended.
      expect(
        posts().find((post) => post.url.endsWith("/work-1/mark-expired"))!.body
      ).toEqual({ expected_version: 5, revision_id: "revision-1" })
    })

    it("hides versions and Mark expired when the server does not list versions", async () => {
      authMock.user = detailedUser
      const valid = { ...revision(), expires_at: "2099-10-30T20:00:00Z" }
      stubRecord(plannedSale(), (url) => {
        if (url.endsWith("/quote-revision")) return json(valid)
        if (url.endsWith("/quote-revisions"))
          return json({ error: { code: "not_found", message: "No" } }, 404)
        return null
      })
      renderQuotes("/quotes/work-1")
      const panel = await screen.findByRole("complementary", {
        name: "Quote details",
      })
      expect(
        await within(panel).findByRole("button", {
          name: "Send approval link",
        })
      ).toBeEnabled()
      expect(
        within(panel).queryByRole("region", { name: "Versions" })
      ).toBeNull()
      expect(
        within(panel).queryByRole("button", { name: "Mark expired" })
      ).toBeNull()
      expect(screen.queryByText(/^Viewed by the customer/)).toBeNull()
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

    it("keeps the accepted revision paper on the order and pauses actions while a revision cannot be read", async () => {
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
      expect(
        await screen.findByRole("button", { name: "Download PDF" })
      ).toBeEnabled()
      cleanup()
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
  })
})
