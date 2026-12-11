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
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SaleReturnSheet } from "@/features/invoices/sale-return-sheet"
import { businessQueryKey } from "@/lib/session-runtime"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import {
  unrecordedLineIdentity,
  type DocumentLineView,
  type PricingSnapshot,
} from "@/lib/types"

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: { id: "u1", username: "cashier", role: "cashier" },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const sale = {
  id: "a764a92c-142b-45f0-84f1-7ab53003c381",
  doc_type: "sale",
  status: "posted",
  doc_number: "SI-1",
  period_id: "per1",
  party_id: "cust1",
  originating_document_id: null,
  linked_document_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: "2026-09-01T00:00:00Z",
  journal_id: "j1",
  tax_status: "not_configured",
  tax_applied: false,
  lines: [
    {
      line_no: 1,
      line_kind: "device",
      variant_id: "v-phone",
      device_id: "dev1",
      service_id: null,
      quantity: "1",
      unit_price: "1500.00",
      unit_cost: null,
      line_amount: "1500.00",
      memo: "",
    },
    {
      line_no: 2,
      line_kind: "service",
      variant_id: null,
      device_id: null,
      service_id: "svc1",
      quantity: "1",
      unit_price: "50.00",
      unit_cost: null,
      line_amount: "50.00",
      memo: "",
    },
  ],
  journal_lines: [],
  settlements: [],
}

type ReturnSearch = { returnFor?: string }

/**
 * Mounts the return sheet the way the Invoices register does: `returnFor` in
 * the URL opens it and closing removes the key.
 */
function renderReturn(originalId: string = sale.id, exchange = false) {
  // Serve linked return history from the stubbed legacy return list.
  const legacyFetch = globalThis.fetch
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      const originMatch = url.match(/\/api\/documents\/([^/]+)\/returns$/)
      if (originMatch) {
        const response = await legacyFetch(
          "/api/documents?doc_type=sale_return",
          init
        )
        const rows = (await response.json()) as {
          originating_document_id: string | null
        }[]
        return json(
          rows.filter((row) => row.originating_document_id === originMatch[1])
        )
      }
      return legacyFetch(url, init)
    })
  )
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
    validateSearch: (search: Record<string, unknown>): ReturnSearch => ({
      returnFor:
        typeof search.returnFor === "string" ? search.returnFor : undefined,
    }),
    component: function ReturnFixture() {
      const search: ReturnSearch = invoicesRoute.useSearch()
      const navigate = useNavigate()
      return (
        <SaleReturnSheet
          originalId={search.returnFor}
          exchange={exchange}
          onClose={() =>
            void navigate({ to: "/invoices", search: {}, replace: true })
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
  const router = createRouter({
    routeTree: rootRoute.addChildren([invoicesRoute, documentRoute]),
    history: createMemoryHistory({
      initialEntries: [`/invoices?returnFor=${encodeURIComponent(originalId)}`],
    }),
  })
  return {
    ...render(<RouterProvider router={router} />),
    queryClient,
    router,
  }
}

type ReturnTestSale = Omit<typeof sale, "lines" | "originating_document_id"> & {
  originating_document_id: string | null
  lines: DocumentLineView[]
}

type ReturnCommand = {
  idempotency_key: string
  period_id: string
  original_sale_id: string
  devices: { device_id: string }[]
  accessories: { variant_id: string; quantity: string }[]
  services: { service_id: string; quantity: string }[]
  settlements: { method: string; amount: string }[]
}

function frozenReturnSale(): ReturnTestSale {
  const pricing: PricingSnapshot = {
    source_type: "base",
    source_label: "Posted price",
    price_group_id: null,
    configured_price: null,
    final_unit_price: "50.00",
    overridden: false,
    net_entitlement: "50.00",
  }
  return {
    ...sale,
    lines: [
      {
        ...sale.lines[0],
        identity: {
          ...unrecordedLineIdentity,
          recorded_at_posting: true,
          product_name: "Original phone",
          variant_name: "128GB",
          sku: "OLD-PHONE",
          imeis: ["000123456789012", "000123456789013"],
          serial: "OLD-SERIAL",
          serial_manufacturer_scope: "Original maker",
        },
        pricing,
      },
      {
        ...sale.lines[1],
        identity: {
          ...unrecordedLineIdentity,
          recorded_at_posting: true,
          service_name: "Original setup",
        },
        pricing,
      },
      {
        ...sale.lines[1],
        line_no: 3,
        line_kind: "accessory",
        variant_id: "v-case",
        service_id: null,
        quantity: "2.0000",
        unit_price: "10.00",
        line_amount: "20.00",
        identity: {
          ...unrecordedLineIdentity,
          recorded_at_posting: true,
          product_name: "Original case",
          variant_name: "Clear",
          sku: "OLD-CASE",
          base_unit_symbol: "old-unit",
          stock_precision_class: "measured",
        },
        pricing,
      },
    ],
  }
}

function stubReturnFlow(
  original: ReturnTestSale,
  preview: () => Response | Promise<Response> = () =>
    json({ gross: "50.00", net: "37.51", allocation_mode: "line" }),
  post: () => Response = () =>
    json({ ...sale, id: "sr1", doc_type: "sale_return", doc_number: "SR-1" }),
  priorReturns: ReturnTestSale[] = [],
  otherSales: ReturnTestSale[] = []
) {
  const requests: { url: string; method: string; body: unknown }[] = []
  const posts: ReturnCommand[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body: unknown =
        typeof init?.body === "string" ? JSON.parse(init.body) : null
      requests.push({ url, method: init?.method ?? "GET", body })
      if (url.endsWith("/api/sales/returns/preview")) return preview()
      if (url.endsWith("/api/sales/returns") && init?.method === "POST") {
        posts.push(body as ReturnCommand)
        return post()
      }
      if (url.includes("/api/documents?doc_type=sale_return"))
        return json(priorReturns)
      if (url.includes("/api/documents?doc_type=sale")) return json([original])
      if (url.endsWith(`/api/documents/${original.id}`)) return json(original)
      const other = otherSales.find((item) =>
        url.endsWith(`/api/documents/${item.id}`)
      )
      if (other) return json(other)
      if (url.endsWith("/api/parties")) return json([])
      if (url.endsWith("/api/variants")) {
        return json([
          {
            id: "v-current-phone",
            sku: "LIVE-PHONE",
            name: "Current phone",
            base_unit_symbol: "live-phone-unit",
          },
          {
            id: "v-case",
            sku: "LIVE-CASE",
            name: "Current case",
            base_unit_symbol: "live-unit",
            stock_precision_class: "whole",
          },
        ])
      }
      if (url.endsWith("/api/services"))
        return json([{ id: "svc1", name: "Current setup", is_active: true }])
      if (url.includes("/api/devices")) {
        return json([
          {
            id: "dev1",
            variant_id: "v-current-phone",
            identifiers: [
              { identifier_type: "imei", value: "999999999999999" },
            ],
          },
        ])
      }
      if (url.endsWith("/api/periods/open")) {
        return json([
          {
            id: "per1",
            name: "QA September 2026",
            starts_on: "2026-09-01",
            ends_on: "2026-09-30",
            status: "open",
          },
        ])
      }
      if (url.endsWith("/api/cash-sessions")) return json([])
      if (url.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-11-16"))
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
  return { requests, posts }
}

async function choosePeriod(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByLabelText("Accounting period"))
  await user.click(await screen.findByRole("option", { name: /QA September/ }))
}

function assertOnlyPreviewPosts(
  requests: { url: string; method: string; body: unknown }[]
) {
  expect(
    requests
      .filter((request) => request.method === "POST")
      .every((request) => request.url.endsWith("/api/sales/returns/preview"))
  ).toBe(true)
}

const saveReturn = () => screen.getByRole("button", { name: "Save return" })

describe("SaleReturnSheet", () => {
  it("returns frozen identities with original quantities after live corrections, and Enter never saves", async () => {
    const original = frozenReturnSale()
    const prior = {
      ...original,
      id: "prior-return",
      doc_type: "sale_return",
      originating_document_id: original.id,
      lines: [
        { ...original.lines[1], quantity: "0.2500" },
        { ...original.lines[2], quantity: "0.5000" },
      ],
    }
    const { requests, posts } = stubReturnFlow(original, undefined, undefined, [
      prior,
    ])
    const user = userEvent.setup()
    renderReturn()
    await choosePeriod(user)
    const device = await screen.findByRole("checkbox", {
      name: "OLD-PHONE · Original phone 128GB · 000123456789012 / 000123456789013 / OLD-SERIAL (Original maker)",
    })
    const accessory = await screen.findByLabelText(
      /OLD-CASE Original case Clear.*1\.5 old-unit left to return/
    )
    const service = await screen.findByRole("checkbox", {
      name: "Original setup · 0.75 left to return",
    })
    expect(
      screen.queryByLabelText(
        /Current phone|Current case|Current setup|live-unit/
      )
    ).not.toBeInTheDocument()
    await user.type(accessory, "1.5001")
    expect(
      await screen.findByText(/Only 1\.5 can be returned/)
    ).toBeInTheDocument()
    await user.click(saveReturn())
    expect(posts).toHaveLength(0)
    await user.clear(accessory)
    await user.type(accessory, "1.25")
    await user.click(device)
    await user.click(service)
    await user.type(await screen.findByLabelText("Cash QAR"), "37.51")
    await waitFor(() =>
      expect(
        screen.getByText(/Refund/, { selector: "span" })
      ).toHaveTextContent("37.51")
    )
    // Enter in the quantity box never saves the return.
    await user.type(accessory, "{Enter}")
    assertOnlyPreviewPosts(requests)
    expect(posts).toHaveLength(0)
    await user.click(saveReturn())
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      period_id: "per1",
      original_sale_id: original.id,
      devices: [{ device_id: "dev1" }],
      accessories: [{ variant_id: "v-case", quantity: "1.25" }],
      services: [{ service_id: "svc1", quantity: "0.7500" }],
      settlements: [{ method: "cash", amount: "37.51" }],
    })
  })

  it("fills an exchange's refund in and goes on to Sell for the new items", async () => {
    const { posts } = stubReturnFlow(frozenReturnSale())
    const user = userEvent.setup()
    const view = renderReturn(sale.id, true)
    await choosePeriod(user)
    await user.click(await screen.findByRole("checkbox", { name: /OLD-PHONE/ }))
    await waitFor(() =>
      expect(screen.getByLabelText("Cash QAR")).toHaveValue("37.51")
    )
    await user.click(screen.getByRole("button", { name: "Choose new items" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      original_sale_id: sale.id,
      settlements: [{ method: "cash", amount: "37.51" }],
    })
    await waitFor(() =>
      expect(view.router.state.location).toMatchObject({
        pathname: "/sell",
        search: { replacementFor: sale.id, exchange: "sr1" },
      })
    )
  })

  it("keeps partial recorded identities explicitly unavailable without substituting live facts", async () => {
    const original = frozenReturnSale()
    original.lines = original.lines.map((line) => ({
      ...line,
      identity: {
        ...unrecordedLineIdentity,
        recorded_at_posting: true,
        sku: line.line_kind === "accessory" ? "OLD-CASE" : null,
      },
    }))
    const { requests } = stubReturnFlow(original)
    renderReturn()
    expect(
      await screen.findByRole("checkbox", {
        name: "Item code unavailable · Device name unavailable · IMEI or serial number unavailable",
      })
    ).toBeInTheDocument()
    expect(
      await screen.findByLabelText(
        /OLD-CASE Accessory name unavailable.*2 left to return/
      )
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("checkbox", {
        name: "Service name unavailable · 1 left to return",
      })
    ).toBeInTheDocument()
    const dialog = within(
      screen.getByRole("dialog", { name: "Return for SI-1" })
    )
    expect(
      dialog.queryByText(
        /LIVE-PHONE|Current phone|999999999999999|LIVE-CASE|Current case|live-unit|Current setup/
      )
    ).not.toBeInTheDocument()
    expect(
      requests.filter((request) => request.method === "POST")
    ).toHaveLength(0)
  })

  it("names empty or unrecorded original identities from the current catalog", async () => {
    for (const mode of ["empty", "unrecorded"] as const) {
      const original = frozenReturnSale()
      original.lines = original.lines.map((line) => ({
        ...line,
        identity:
          mode === "empty"
            ? unrecordedLineIdentity
            : { ...line.identity!, recorded_at_posting: false },
        pricing: undefined,
      }))
      const { requests } = stubReturnFlow(original)
      const view = renderReturn()
      expect(
        await screen.findByRole("checkbox", {
          name: "LIVE-PHONE Current phone · 999999999999999",
        })
      ).toBeInTheDocument()
      expect(
        await screen.findByLabelText(
          /LIVE-CASE Current case.*2 live-unit left to return/
        )
      ).toBeInTheDocument()
      expect(
        await screen.findByRole("checkbox", {
          name: "Current setup · 1 left to return",
        })
      ).toBeInTheDocument()
      expect(
        requests.filter((request) => request.method === "POST")
      ).toHaveLength(0)
      view.unmount()
    }
  })

  it("checks accessory quantities inline and leaves blank ones unselected", async () => {
    const original = frozenReturnSale()
    original.lines = [
      {
        ...original.lines[2],
        identity: {
          ...original.lines[2].identity!,
          stock_precision_class: "whole",
        },
      },
      {
        ...original.lines[2],
        line_no: 4,
        variant_id: "v-cable",
        identity: {
          ...original.lines[2].identity!,
          product_name: "Original cable",
          sku: "OLD-CABLE",
        },
      },
    ]
    const { posts } = stubReturnFlow(original)
    const user = userEvent.setup()
    renderReturn()
    await choosePeriod(user)
    const input = await screen.findByLabelText(/OLD-CASE Original case/)
    const second = await screen.findByLabelText(/OLD-CABLE Original cable/)
    expect(input).toHaveAttribute("inputmode", "decimal")
    await user.click(saveReturn())
    expect(
      await screen.findByText("Choose at least one item.")
    ).toBeInTheDocument()
    await user.type(input, "1.5")
    const wholeError = await screen.findByText(
      /OLD-CASE Original case Clear: This accessory was sold in whole units, so enter a whole number/
    )
    expect(wholeError).toHaveAttribute("id", "sr-acc-v-case-error")
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input.getAttribute("aria-describedby") ?? "").toContain(
      "sr-acc-v-case-error"
    )
    await user.clear(input)
    await user.type(input, "1.23456")
    expect(
      await screen.findByText(/Accessory quantity can have up to 4 decimals/)
    ).toBeInTheDocument()
    await user.clear(input)
    await user.type(input, "5")
    expect(
      await screen.findByText(/Only 2 can be returned/)
    ).toBeInTheDocument()
    await user.clear(input)
    await user.type(input, "1")
    await waitFor(() => expect(input).not.toHaveAttribute("aria-invalid"))
    expect(second).toHaveValue("")
    expect(second).not.toHaveAttribute("aria-invalid")
    expect(
      screen.queryByText("Choose at least one item.")
    ).not.toBeInTheDocument()
    expect(posts).toHaveLength(0)
  })

  it("explains a failed refund check, retries only the check, and resends a rejected return with the same key", async () => {
    let previewAttempts = 0
    let completeRetry: ((response: Response) => void) | undefined
    const retryResponse = new Promise<Response>((resolve) => {
      completeRetry = resolve
    })
    let postAttempts = 0
    const { requests, posts } = stubReturnFlow(
      frozenReturnSale(),
      () => {
        previewAttempts += 1
        return previewAttempts === 1
          ? json(
              { error: { code: "internal", message: "Preview failed" } },
              500
            )
          : retryResponse
      },
      () => {
        postAttempts += 1
        return postAttempts === 1
          ? json(
              { error: { code: "validation_failed", message: "Try again" } },
              400
            )
          : json({
              ...sale,
              id: "sr1",
              doc_type: "sale_return",
              doc_number: "SR-1",
            })
      }
    )
    const user = userEvent.setup()
    renderReturn()
    await choosePeriod(user)
    const service = await screen.findByRole("checkbox", {
      name: "Original setup · 1 left to return",
    })
    await user.click(service)
    expect(
      await screen.findByText("Could not check return refund")
    ).toBeInTheDocument()
    expect(service).toBeChecked()
    await user.type(screen.getByLabelText("Cash QAR"), "37.51")
    await user.click(saveReturn())
    expect(posts).toHaveLength(0)
    await user.click(
      screen.getByRole("button", { name: "Try refund check again" })
    )
    expect(
      await screen.findByLabelText("Checking return refund")
    ).toBeInTheDocument()
    assertOnlyPreviewPosts(requests)
    await act(async () => {
      completeRetry?.(
        json({ gross: "50.00", net: "37.51", allocation_mode: "line" })
      )
    })
    const previewRequests = requests.filter((request) =>
      request.url.endsWith("/api/sales/returns/preview")
    )
    expect(previewRequests).toHaveLength(2)
    expect(previewRequests[1].body).toEqual(previewRequests[0].body)
    expect(previewRequests[1].body).toEqual({
      original_sale_id: sale.id,
      devices: [],
      accessories: [],
      services: [{ service_id: "svc1", quantity: "1.0000" }],
    })
    // A refund that does not match the checked amount never saves.
    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(screen.getByLabelText("Cash QAR"), "50")
    await user.click(saveReturn())
    expect(
      await screen.findByText("Refund must equal QAR 37.51.")
    ).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(screen.getByLabelText("Cash QAR"), "37.51")
    await user.click(saveReturn())
    expect(await screen.findByText("Request failed")).toBeInTheDocument()
    expect(service).toBeChecked()
    await user.click(saveReturn())
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]).toEqual(posts[0])
    expect(posts[0].settlements).toEqual([
      { method: "cash", amount: "37.51", cash_session_id: null },
    ])
    expect(await screen.findByText("Document page")).toBeInTheDocument()
  })

  it("blocks a stale cached refund during a failed recheck and accepts an exact zero refund after retry", async () => {
    let previewAttempts = 0
    let completeRefetch: ((response: Response) => void) | undefined
    const refetchResponse = new Promise<Response>((resolve) => {
      completeRefetch = resolve
    })
    const { requests, posts } = stubReturnFlow(frozenReturnSale(), () => {
      previewAttempts += 1
      if (previewAttempts === 1)
        return json({ gross: "50.00", net: "37.51", allocation_mode: "line" })
      if (previewAttempts === 2) return refetchResponse
      return json({ gross: "50.00", net: "0.00", allocation_mode: "line" })
    })
    const user = userEvent.setup()
    const { queryClient } = renderReturn()
    await choosePeriod(user)
    await user.click(
      await screen.findByRole("checkbox", {
        name: "Original setup · 1 left to return",
      })
    )
    await user.type(await screen.findByLabelText("Cash QAR"), "37.51")
    await act(async () => {
      void queryClient.invalidateQueries({
        predicate: (query) => query.queryKey.includes("sale-return-preview"),
      })
    })
    expect(
      await screen.findByLabelText("Checking return refund")
    ).toBeInTheDocument()
    await act(async () => {
      completeRefetch?.(
        json({ error: { code: "internal", message: "Refetch failed" } }, 500)
      )
    })
    expect(
      await screen.findByText("Could not check return refund")
    ).toBeInTheDocument()
    const cached = queryClient
      .getQueryCache()
      .findAll({
        predicate: (query) => query.queryKey.includes("sale-return-preview"),
      })
      .find((query) => query.state.data)
    expect(cached?.state.data).toMatchObject({ net: "37.51" })
    // The cached refund cannot save while the recheck failed.
    await user.click(saveReturn())
    expect(posts).toHaveLength(0)
    await user.click(
      screen.getByRole("button", { name: "Try refund check again" })
    )
    await waitFor(() =>
      expect(
        screen.queryByText("Could not check return refund")
      ).not.toBeInTheDocument()
    )
    // The server now refunds nothing, so 37.51 no longer matches.
    await user.click(saveReturn())
    expect(
      await screen.findByText("Refund must equal QAR 0.00.")
    ).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    await user.clear(screen.getByLabelText("Cash QAR"))
    const previews = requests.filter((request) =>
      request.url.endsWith("/api/sales/returns/preview")
    )
    expect(previews).toHaveLength(3)
    expect(previews[2].body).toEqual(previews[0].body)
    assertOnlyPreviewPosts(requests)
    await user.click(saveReturn())
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      original_sale_id: sale.id,
      services: [{ service_id: "svc1", quantity: "1.0000" }],
      settlements: [],
    })
  })

  it.each([
    [
      "offers On account while the invoice still has an open receivable",
      "20.00",
      true,
    ],
    ["hides On account once the invoice is paid", "0.00", false],
  ])("%s", async (_name, openAmount, offered) => {
    stubReturnFlow(frozenReturnSale())
    // Serve the invoice's balances; the server refuses On account beyond them.
    const flowFetch = globalThis.fetch
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith(`/api/documents/${sale.id}/balances`))
          return json({
            business_id: "b1",
            document_id: sale.id,
            balances: [
              {
                entry_id: "entry-1",
                entry_kind: "receivable",
                original_amount: "50.00",
                open_amount: openAmount,
                allocated_amount: "0.00",
                allocations: [],
              },
            ],
            allocation_detail_availability: "available",
          })
        return flowFetch(url, init)
      })
    )
    const user = userEvent.setup()
    renderReturn()
    await choosePeriod(user)
    await user.click(
      await screen.findByRole("checkbox", {
        name: "Original setup · 1 left to return",
      })
    )
    expect(await screen.findByLabelText("Cash QAR")).toBeInTheDocument()
    if (offered) {
      expect(await screen.findByLabelText("On account QAR")).toBeInTheDocument()
    } else {
      expect(screen.queryByLabelText("On account QAR")).not.toBeInTheDocument()
    }
  })

  it("starts a fresh selection and refund for another invoice", async () => {
    const original = frozenReturnSale()
    const other = { ...frozenReturnSale(), id: "sale-2", doc_number: "SI-2" }
    stubReturnFlow(original, undefined, undefined, [], [other])
    const user = userEvent.setup()
    const { router } = renderReturn()
    await choosePeriod(user)
    await user.click(
      await screen.findByRole("checkbox", {
        name: "Original setup · 1 left to return",
      })
    )
    await user.type(screen.getByLabelText("Cash QAR"), "50")
    await act(async () => {
      await router.navigate({
        to: "/invoices",
        search: { returnFor: "sale-2" },
      })
    })
    expect(
      await screen.findByRole("dialog", { name: "Return for SI-2" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("checkbox", {
        name: "Original setup · 1 left to return",
      })
    ).not.toBeChecked()
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("")
    expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("")
  })

  it("drops an earlier invoice's refusal when another invoice opens", async () => {
    const original = frozenReturnSale()
    const other = { ...frozenReturnSale(), id: "sale-2", doc_number: "SI-2" }
    stubReturnFlow(
      original,
      undefined,
      () =>
        json(
          { error: { code: "validation_failed", message: "Refund too large" } },
          400
        ),
      [],
      [other]
    )
    const user = userEvent.setup()
    const { router } = renderReturn()
    await choosePeriod(user)
    await user.click(
      await screen.findByRole("checkbox", {
        name: "Original setup · 1 left to return",
      })
    )
    await user.type(screen.getByLabelText("Cash QAR"), "37.51")
    await user.click(saveReturn())
    expect(await screen.findByText(/Refund too large/)).toBeInTheDocument()
    await act(async () => {
      await router.navigate({
        to: "/invoices",
        search: { returnFor: "sale-2" },
      })
    })
    expect(
      await screen.findByRole("dialog", { name: "Return for SI-2" })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Refund too large/)).toBeNull()
  })

  it("freezes the command after an unknown outcome and refreshes stock and balances after success", async () => {
    let postAttempts = 0
    const { posts } = stubReturnFlow(frozenReturnSale(), undefined, () => {
      postAttempts += 1
      return postAttempts === 1
        ? json({ error: { code: "internal", message: "write failed" } }, 500)
        : json({
            ...sale,
            id: "sr1",
            doc_type: "sale_return",
            doc_number: "SR-1",
          })
    })
    const user = userEvent.setup()
    const { queryClient } = renderReturn()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    await choosePeriod(user)
    const service = await screen.findByRole("checkbox", {
      name: "Original setup · 1 left to return",
    })
    await user.click(service)
    await user.type(await screen.findByLabelText("Cash QAR"), "37.51")
    await waitFor(() =>
      expect(
        screen.getByText(/Refund/, { selector: "span" })
      ).toHaveTextContent("37.51")
    )
    await user.click(saveReturn())
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(
      screen.getByText(/We couldn.t confirm this was saved/)
    ).toBeInTheDocument()
    // The retained command cannot be edited or abandoned.
    expect(screen.getByLabelText("Cash QAR")).toBeDisabled()
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("dialog", { name: "Return for SI-1" })
    ).toBeInTheDocument()
    await user.click(retry)
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]).toEqual(posts[0])
    expect(await screen.findByText("Document page")).toBeInTheDocument()
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey)
    expect(keys).toContainEqual(businessQueryKey(["inventory"]))
    expect(keys).toContainEqual(businessQueryKey(["reports"]))
    expect(keys).toContainEqual(businessQueryKey(["devices"]))
  })

  it("opens for returnFor and clears it when closed", async () => {
    const original = frozenReturnSale()
    stubReturnFlow(original)
    const user = userEvent.setup()
    const { router } = renderReturn(original.id)
    expect(
      await screen.findByRole("dialog", { name: "Return for SI-1" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Return for SI-1" })
      ).not.toBeInTheDocument()
    )
    await waitFor(() => expect(router.state.location.search).toEqual({}))
  })
})
