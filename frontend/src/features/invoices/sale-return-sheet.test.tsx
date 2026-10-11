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
import {
  unrecordedLineIdentity,
  type DocumentLineView,
  type PricingSnapshot,
} from "@/lib/types"

vi.mock("@/lib/auth", () => ({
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
function renderReturn(originalId: string = sale.id) {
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
  priorReturns: ReturnTestSale[] = []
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
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
  return { requests, posts }
}

async function openReturn(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByLabelText("Accounting period"))
  await user.click(await screen.findByRole("option", { name: /QA September/ }))
}

function assertOnlyPreviewPosts(
  requests: { url: string; method: string; body: unknown }[]
) {
  expect(
    requests.filter((request) => request.method === "POST").length
  ).toBeGreaterThan(0)
  expect(
    requests
      .filter((request) => request.method === "POST")
      .every((request) => request.url.endsWith("/api/sales/returns/preview"))
  ).toBe(true)
}

describe("SaleReturnSheet", () => {
  it("returns frozen device, accessory and service identities with original quantities and IDs after live corrections", async () => {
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
    await openReturn(user)
    const device = await screen.findByRole("checkbox", {
      name: /OLD-PHONE · Original phone 128GB · 000123456789012 \/ 000123456789013 \/ OLD-SERIAL \(Original maker\)/,
    })
    const accessory = await screen.findByLabelText(
      /OLD-CASE Original case Clear remaining 1.5000 old-unit/
    )
    const service = await screen.findByRole("checkbox", {
      name: "Original setup remaining 0.7500",
    })
    expect(
      screen.queryByLabelText(
        /Current phone|Current case|Current setup|live-unit/
      )
    ).not.toBeInTheDocument()
    await user.type(accessory, "1.5001")
    expect(
      await screen.findByText(/Quantity is more than the remaining 1.5000/)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.clear(accessory)
    await user.type(accessory, "1.25")
    await user.click(device)
    await user.click(service)
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "37.51")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "Review return" })
    ).toBeInTheDocument()
    assertOnlyPreviewPosts(requests)
    expect(posts).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Save return" }))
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
    const user = userEvent.setup()
    renderReturn()
    await openReturn(user)
    expect(
      await screen.findByRole("checkbox", {
        name: "Product code unavailable · Device name unavailable · IMEI or serial number unavailable",
      })
    ).toBeInTheDocument()
    expect(
      await screen.findByLabelText(
        /OLD-CASE Accessory name unavailable remaining 2.0000 unit unavailable/
      )
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("checkbox", {
        name: "Service name unavailable remaining 1.0000",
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
    expect(dialog.queryByText(/Current identity/)).not.toBeInTheDocument()
    expect(
      requests.filter((request) => request.method === "POST")
    ).toHaveLength(0)
  })

  it.each(["empty", "unrecorded"] as const)(
    "labels %s original identity as a current fallback",
    async (mode) => {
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
      const user = userEvent.setup()
      renderReturn()
      await openReturn(user)
      expect(
        await screen.findByRole("checkbox", {
          name: "LIVE-PHONE Current phone · 999999999999999 · Current details (not saved with the sale)",
        })
      ).toBeInTheDocument()
      expect(
        await screen.findByLabelText(
          "LIVE-CASE Current case remaining 2.0000 live-unit · Current details (not saved with the sale)"
        )
      ).toBeInTheDocument()
      expect(
        await screen.findByRole("checkbox", {
          name: "Current setup remaining 1.0000 · Current details (not saved with the sale)",
        })
      ).toBeInTheDocument()
      expect(
        requests.filter((request) => request.method === "POST")
      ).toHaveLength(0)
    }
  )

  it("explains initial preview failure and retries only the retained refund check before explicit posting", async () => {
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
    await openReturn(user)
    const service = await screen.findByRole("checkbox", {
      name: "Original setup remaining 1.0000",
    })
    await user.click(service)
    expect(
      await screen.findByText("Could not check return refund")
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Your invoice and items are kept/)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(service).toBeChecked()
    await user.click(
      screen.getByRole("button", { name: "Try refund check again" })
    )
    expect(
      await screen.findByLabelText("Checking return refund")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    assertOnlyPreviewPosts(requests)
    await act(async () => {
      completeRetry?.(
        json({ gross: "50.00", net: "37.51", allocation_mode: "line" })
      )
    })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    const previewRequests = requests.filter((request) =>
      request.url.endsWith("/api/sales/returns/preview")
    )
    expect(previewRequests).toHaveLength(2)
    expect(previewRequests[0].body).toEqual(previewRequests[1].body)
    expect(previewRequests[1].body).toEqual({
      original_sale_id: sale.id,
      devices: [],
      accessories: [],
      services: [{ service_id: "svc1", quantity: "1.0000" }],
    })
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "50")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(screen.getByLabelText("Cash QAR"), "37.51")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    assertOnlyPreviewPosts(requests)
    const postButton = await screen.findByRole("button", {
      name: "Save return",
    })
    await user.click(postButton)
    expect(await screen.findByText("Request failed")).toBeInTheDocument()
    await user.click(postButton)
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]).toEqual(posts[0])
    expect(posts[0].settlements).toEqual([
      { method: "cash", amount: "37.51", cash_session_id: null },
    ])
    expect(await screen.findByText("Document page")).toBeInTheDocument()
  })

  it("blocks stale cached preview during failed refetch and accepts an exact zero server refund after retry", async () => {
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
    await openReturn(user)
    await user.click(
      await screen.findByRole("checkbox", {
        name: "Original setup remaining 1.0000",
      })
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "37.51")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("button", { name: "Save return" })
    ).toBeEnabled()
    assertOnlyPreviewPosts(requests)
    await act(async () => {
      void queryClient.invalidateQueries({
        predicate: (query) => query.queryKey.includes("sale-return-preview"),
      })
    })
    expect(
      await screen.findByLabelText("Checking return refund")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Choose return items" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save return" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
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
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(
      screen.getByRole("checkbox", { name: "Original setup remaining 1.0000" })
    ).toBeChecked()
    assertOnlyPreviewPosts(requests)
    await user.click(
      screen.getByRole("button", { name: "Try refund check again" })
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByLabelText("Cash QAR")).toHaveValue("37.51")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.clear(screen.getByLabelText("Cash QAR"))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const previews = requests.filter((request) =>
      request.url.endsWith("/api/sales/returns/preview")
    )
    expect(previews).toHaveLength(3)
    expect(previews[1].body).toEqual(previews[0].body)
    expect(previews[2].body).toEqual(previews[0].body)
    assertOnlyPreviewPosts(requests)
    await user.click(await screen.findByRole("button", { name: "Save return" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      original_sale_id: sale.id,
      services: [{ service_id: "svc1", quantity: "1.0000" }],
      settlements: [],
    })
  })

  it.each(["refund", "review"] as const)(
    "keeps refund-check recovery reachable after a failed refetch from the %s step",
    async (step) => {
      let previewAttempts = 0
      const { requests, posts } = stubReturnFlow(frozenReturnSale(), () => {
        previewAttempts += 1
        return previewAttempts === 2
          ? json(
              { error: { code: "internal", message: "Preview unavailable" } },
              500
            )
          : json({ gross: "50.00", net: "37.51", allocation_mode: "line" })
      })
      const user = userEvent.setup()
      const { queryClient } = renderReturn()
      await openReturn(user)
      await user.click(
        await screen.findByRole("checkbox", {
          name: "Original setup remaining 1.0000",
        })
      )
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
      )
      await user.click(screen.getByRole("button", { name: "Continue" }))
      await user.type(await screen.findByLabelText("Cash QAR"), "37.51")
      if (step === "review") {
        await user.click(screen.getByRole("button", { name: "Continue" }))
        expect(
          await screen.findByRole("button", { name: "Save return" })
        ).toBeEnabled()
      } else {
        expect(
          screen.getByRole("heading", { name: "Refund details" })
        ).toBeInTheDocument()
      }
      await act(async () => {
        await queryClient.invalidateQueries({
          predicate: (query) => query.queryKey.includes("sale-return-preview"),
        })
      })
      const error = await screen.findByText("Could not check return refund")
      // Recovery belongs to the whole flow, so no step panel can hide it.
      const flow = screen
        .getByRole("heading", { name: "Choose return items" })
        .closest("section")
      expect(flow).not.toContainElement(error)
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
      assertOnlyPreviewPosts(requests)
      expect(posts).toHaveLength(0)
      await user.click(
        screen.getByRole("button", { name: "Try refund check again" })
      )
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
      )
      expect(
        screen.getByRole("checkbox", {
          name: "Original setup remaining 1.0000",
        })
      ).toBeChecked()
      await user.click(screen.getByRole("button", { name: "Continue" }))
      expect(await screen.findByLabelText("Cash QAR")).toHaveValue("37.51")
      assertOnlyPreviewPosts(requests)
      expect(posts).toHaveLength(0)
      expect(previewAttempts).toBe(3)
    }
  )

  it("picks original invoice labels and retries the same return key", async () => {
    const keys: string[] = []
    let posts = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) return json([])
        if (url.includes("/api/documents?doc_type=sale")) return json([sale])
        if (url.endsWith(`/api/documents/${sale.id}`)) return json(sale)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-phone",
              product_id: "p1",
              sku: "QA-PHONE",
              name: "QA Phone 128GB",
              tracking_mode: "serialized",
              condition_default: "new",
              required_identifier_kind: "imei",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/services")) {
          return json([
            { id: "svc1", name: "QA Setup", notes: "", is_active: true },
          ])
        }
        if (url.includes("/api/devices")) {
          return json([
            {
              id: "dev1",
              variant_id: "v-phone",
              condition_at_acquisition: "new",
              status: "sold",
              acquisition_cost: null,
              current_cost: null,
              notes: "",
              identifiers: [
                {
                  id: "i1",
                  identifier_type: "imei",
                  value: "111111111111111",
                  manufacturer_scope: null,
                },
              ],
              warranties: [],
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
        if (url.endsWith("/api/sales/returns") && init?.method === "POST") {
          posts += 1
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as {
            idempotency_key: string
            original_sale_id: string
            devices: { device_id: string }[]
            services: { service_id: string }[]
          }
          keys.push(body.idempotency_key)
          if (posts === 1) {
            return json(
              { error: { code: "internal", message: "write failed" } },
              500
            )
          }
          return json({
            ...sale,
            id: "sr1",
            doc_type: "sale_return",
            doc_number: "SR-1",
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderReturn(sale.id)
    expect(
      await screen.findByRole("button", { name: "Continue" })
    ).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: /Post.*return/ })
    ).not.toBeInTheDocument()
    expect(keys).toHaveLength(0)
    const origin = await screen.findByLabelText("Original invoice")
    await user.click(origin)
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · QA Customer/ })
    )
    expect(origin).toHaveTextContent("SI-1 · QA Customer")
    expect(origin).not.toHaveTextContent(sale.id)
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    await user.click(
      await screen.findByRole("checkbox", { name: /QA-PHONE QA Phone 128GB/ })
    )
    await user.click(
      await screen.findByRole("checkbox", { name: /QA Setup remaining/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "1550")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const post = screen.getAllByRole("button", { name: "Save return" })[0]
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(1))
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(2))
    expect(keys[0]).toBe(keys[1])
    expect(await screen.findByText("Document page")).toBeInTheDocument()
  })

  it("posts remaining service quantity on a partial return", async () => {
    const posts: { quantity?: string; service_id: string }[] = []
    const prior = {
      ...sale,
      id: "sr-prior",
      doc_type: "sale_return",
      doc_number: "SR-0",
      originating_document_id: sale.id,
      lines: [
        {
          line_no: 1,
          line_kind: "service",
          variant_id: null,
          device_id: null,
          service_id: "svc1",
          quantity: "0.2500",
          unit_price: "50.00",
          unit_cost: null,
          line_amount: "12.50",
          memo: "",
        },
      ],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) {
          return json([prior])
        }
        if (url.includes("/api/documents?doc_type=sale")) return json([sale])
        if (url.endsWith(`/api/documents/${sale.id}`)) return json(sale)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) return json([])
        if (url.endsWith("/api/services")) {
          return json([
            { id: "svc1", name: "QA Setup", notes: "", is_active: true },
          ])
        }
        if (url.includes("/api/devices")) return json([])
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
        if (url.endsWith("/api/sales/returns") && init?.method === "POST") {
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as { services: { service_id: string; quantity?: string }[] }
          posts.push(...body.services)
          return json({
            ...sale,
            id: "sr1",
            doc_type: "sale_return",
            doc_number: "SR-1",
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderReturn(sale.id)
    await user.click(await screen.findByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · QA Customer/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    expect(
      await screen.findByRole("checkbox", {
        name: /QA Setup remaining 0.7500/,
      })
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("checkbox", { name: /QA Setup remaining 0.7500/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "37.50")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getAllByRole("button", { name: "Save return" })[0])
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ service_id: "svc1", quantity: "0.7500" })
  })

  it("clears settlement when original invoice changes", async () => {
    const sale2 = { ...sale, id: "sale-2", doc_number: "SI-2" }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) return json([])
        if (url.includes("/api/documents?doc_type=sale"))
          return json([sale, sale2])
        if (url.endsWith(`/api/documents/${sale.id}`)) return json(sale)
        if (url.endsWith(`/api/documents/${sale2.id}`)) return json(sale2)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) return json([])
        if (url.endsWith("/api/services")) return json([])
        if (url.includes("/api/devices")) return json([])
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
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderReturn(sale.id)
    await user.click(await screen.findByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · QA Customer/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    await user.click(
      await screen.findByRole("checkbox", { name: /Service remaining/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const cash = await screen.findByLabelText("Cash QAR")
    await user.type(cash, "50")
    expect(cash).toHaveValue("50")
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-2 · QA Customer/ })
    )
    expect(screen.queryByLabelText("Cash QAR")).not.toBeInTheDocument()
    await user.click(
      await screen.findByRole("checkbox", { name: /Service remaining/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByLabelText("Cash QAR")).toHaveValue("")
    expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("")
    expect(screen.getByLabelText("On account QAR")).toHaveValue("")
  })

  it("associates invalid accessory quantities inline and blocks Continue", async () => {
    const accessorySale = {
      ...sale,
      id: "sale-acc",
      doc_number: "SI-ACC",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-acc1",
          device_id: null,
          service_id: null,
          quantity: "2.0000",
          unit_price: "10.00",
          unit_cost: null,
          line_amount: "20.00",
          memo: "",
          identity: {
            recorded_at_posting: true,
            product_name: "QA Case",
            variant_name: "QA Case",
            sku: "QA-CASE",
            imeis: [],
            serial: null,
            serial_manufacturer_scope: null,
            service_name: null,
            stock_precision_class: "whole",
          },
        },
      ],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) return json([])
        if (url.includes("/api/documents?doc_type=sale"))
          return json([accessorySale])
        if (url.endsWith(`/api/documents/${accessorySale.id}`))
          return json(accessorySale)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-acc1",
              product_id: "p1",
              sku: "QA-CASE",
              name: "QA Case",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/services")) return json([])
        if (url.includes("/api/devices")) return json([])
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
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderReturn(accessorySale.id)
    await user.click(await screen.findByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-ACC · QA Customer/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    const input = await screen.findByLabelText(/QA-CASE QA Case remaining/)
    expect(input).toHaveAttribute("inputmode", "decimal")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.type(input, "1.5")
    const wholeError = await screen.findByText(
      /QA-CASE QA Case: This accessory was sold in whole units, so enter a whole number/
    )
    expect(wholeError).toHaveAttribute("id", "sr-acc-v-acc1-error")
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input.getAttribute("aria-describedby") ?? "").toContain(
      "sr-acc-v-acc1-error"
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.clear(input)
    await user.type(input, "1.23456")
    expect(
      await screen.findByText(
        /QA-CASE QA Case: Accessory quantity can have up to 4 decimals/
      )
    ).toBeInTheDocument()
    expect(input).toHaveAttribute("aria-invalid", "true")
    await user.clear(input)
    await user.type(input, "5")
    expect(
      await screen.findByText(
        /QA-CASE QA Case: Quantity is more than the remaining 2.0000 for that accessory/
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.clear(input)
    await user.type(input, "1")
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    )
    expect(input).not.toHaveAttribute("aria-invalid")
    expect(screen.getByRole("button", { name: "Continue" })).not.toBeDisabled()
  })

  it("keeps blank accessory quantities unselected with partial selection", async () => {
    const accessorySale = {
      ...sale,
      id: "sale-acc2",
      doc_number: "SI-ACC2",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-acc1",
          device_id: null,
          service_id: null,
          quantity: "2.0000",
          unit_price: "10.00",
          unit_cost: null,
          line_amount: "20.00",
          memo: "",
          identity: {
            recorded_at_posting: true,
            product_name: "QA Case",
            variant_name: "QA Case",
            sku: "QA-CASE",
            imeis: [],
            serial: null,
            serial_manufacturer_scope: null,
            service_name: null,
            stock_precision_class: "measured",
          },
        },
        {
          line_no: 2,
          line_kind: "accessory",
          variant_id: "v-acc2",
          device_id: null,
          service_id: null,
          quantity: "1.5000",
          unit_price: "4.00",
          unit_cost: null,
          line_amount: "6.00",
          memo: "",
          identity: {
            recorded_at_posting: true,
            product_name: "QA Cable",
            variant_name: "QA Cable",
            sku: "QA-CABLE",
            imeis: [],
            serial: null,
            serial_manufacturer_scope: null,
            service_name: null,
            stock_precision_class: "measured",
          },
        },
      ],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) return json([])
        if (url.includes("/api/documents?doc_type=sale"))
          return json([accessorySale])
        if (url.endsWith(`/api/documents/${accessorySale.id}`))
          return json(accessorySale)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-acc1",
              product_id: "p1",
              sku: "QA-CASE",
              name: "QA Case",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              is_active: true,
            },
            {
              id: "v-acc2",
              product_id: "p2",
              sku: "QA-CABLE",
              name: "QA Cable",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/services")) return json([])
        if (url.includes("/api/devices")) return json([])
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
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderReturn(accessorySale.id)
    await user.click(await screen.findByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-ACC2 · QA Customer/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    const first = await screen.findByLabelText(/QA-CASE QA Case remaining/)
    const second = await screen.findByLabelText(/QA-CABLE QA Cable remaining/)
    expect(second).toHaveValue("")
    expect(second).not.toHaveAttribute("aria-invalid")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    await user.type(first, "1.25")
    expect(first).not.toHaveAttribute("aria-invalid")
    expect(second).not.toHaveAttribute("aria-invalid")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByText("Selected 1 accessory.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).not.toBeDisabled()
  })

  it("preserves accessory quantities across a rejected post with the same key", async () => {
    const accessorySale = {
      ...sale,
      id: "sale-acc3",
      doc_number: "SI-ACC3",
      lines: [
        {
          line_no: 1,
          line_kind: "accessory",
          variant_id: "v-acc1",
          device_id: null,
          service_id: null,
          quantity: "2.0000",
          unit_price: "10.00",
          unit_cost: null,
          line_amount: "20.00",
          memo: "",
          identity: {
            recorded_at_posting: true,
            product_name: "QA Case",
            variant_name: "QA Case",
            sku: "QA-CASE",
            imeis: [],
            serial: null,
            serial_manufacturer_scope: null,
            service_name: null,
            stock_precision_class: "measured",
          },
        },
      ],
    }
    const keys: string[] = []
    let posts = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = input
        if (url.includes("/api/documents?doc_type=sale_return")) return json([])
        if (url.includes("/api/documents?doc_type=sale"))
          return json([accessorySale])
        if (url.endsWith(`/api/documents/${accessorySale.id}`))
          return json(accessorySale)
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-acc1",
              product_id: "p1",
              sku: "QA-CASE",
              name: "QA Case",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/services")) return json([])
        if (url.includes("/api/devices")) return json([])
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
        if (url.endsWith("/api/sales/returns") && init?.method === "POST") {
          posts += 1
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as { idempotency_key: string }
          keys.push(body.idempotency_key)
          if (posts === 1) {
            return json(
              { error: { code: "validation_failed", message: "write failed" } },
              400
            )
          }
          return json({
            ...sale,
            id: "sr1",
            doc_type: "sale_return",
            doc_number: "SR-1",
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderReturn(accessorySale.id)
    await user.click(await screen.findByLabelText("Original invoice"))
    await user.click(
      await screen.findByRole("option", { name: /SI-ACC3 · QA Customer/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(
      await screen.findByRole("option", { name: /QA September/ })
    )
    const input = await screen.findByLabelText(/QA-CASE QA Case remaining/)
    await user.type(input, "1")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "10")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const post = screen.getAllByRole("button", { name: "Save return" })[0]
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(1))
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByRole("button", { name: "Back" }))
    const retained = await screen.findByLabelText(/QA-CASE QA Case remaining/)
    expect(retained).toHaveValue("1")
    expect(retained).not.toHaveAttribute("aria-invalid")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByLabelText("Cash QAR")).toHaveValue("10")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getAllByRole("button", { name: "Save return" })[0])
    await waitFor(() => expect(keys).toHaveLength(2))
    expect(keys[0]).toBe(keys[1])
    expect(await screen.findByText("Document page")).toBeInTheDocument()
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
    await openReturn(user)
    await user.click(
      await screen.findByRole("checkbox", {
        name: "Original setup remaining 1.0000",
      })
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "37.51")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("button", { name: "Save return" }))
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(
      screen.getByText(/We couldn.t confirm this was saved/)
    ).toBeInTheDocument()
    // The retained command cannot be edited or abandoned.
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    await user.click(retry)
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]).toEqual(posts[0])
    expect(await screen.findByText("Document page")).toBeInTheDocument()
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey)
    expect(keys).toContainEqual(businessQueryKey(["inventory"]))
    expect(keys).toContainEqual(businessQueryKey(["reports"]))
    expect(keys).toContainEqual(businessQueryKey(["devices"]))
  })

  it("opens the guided return for returnFor and clears it when closed", async () => {
    const original = frozenReturnSale()
    stubReturnFlow(original)
    const user = userEvent.setup()
    const { router } = renderReturn(original.id)
    const dialog = await screen.findByRole("dialog", {
      name: "Return for SI-1",
    })
    expect(dialog).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Return for SI-1" })
      ).not.toBeInTheDocument()
    )
    await waitFor(() => expect(router.state.location.search).toEqual({}))
  })
})
