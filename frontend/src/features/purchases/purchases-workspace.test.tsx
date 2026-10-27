import {
  blockRetainedPosting,
  hasRetainedPosting,
} from "@/components/command-palette/retained-posting-guard"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  useBlocker,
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { PurchasesWorkspace } from "./purchases-workspace"
import {
  validatePurchasesSearch,
  type PurchasesSearch,
} from "./purchase-bill-search"
import { useBatchedSearchPatch } from "@/lib/route-search"
import type { AuthUser, DocumentListRow, Variant } from "@/lib/types"
import type { LabelCode } from "@/lib/label-codes"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { roleCapabilities } from "@/test/permission-fixtures"

const authMock = vi.hoisted(() => ({
  user: { id: "u1", username: "books", role: "accountant" } as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: authMock.user,
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

// The camera reads a dual-SIM phone's box label, unless a test sets another.
const box = vi.hoisted(() => ({
  dualSim: [
    { kind: "imei", value: "490154203237518" },
    { kind: "imei", value: "356938035643809" },
    { kind: "barcode", value: "8806095299525" },
    { kind: "serial", value: "R58N12345AB" },
  ] as { kind: string; value: string }[],
  label: [] as { kind: string; value: string }[],
}))
vi.mock("@/features/sell/identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({
    onLabel,
    onOpenChange,
  }: {
    onLabel?: (codes: LabelCode[]) => void
    onOpenChange: (open: boolean) => void
  }) => (
    <button
      type="button"
      onClick={() => {
        onLabel?.(box.label as LabelCode[])
        onOpenChange(false)
      }}
    >
      Read test box label
    </button>
  ),
}))

const originalViewportWidth = window.innerWidth
beforeEach(() => {
  box.label = box.dualSim
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1280,
  })
})

afterEach(() => {
  authMock.user = { id: "u1", username: "books", role: "accountant" }
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: originalViewportWidth,
  })
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const purchase = {
  id: "po1",
  doc_type: "supplier_purchase",
  status: "posted",
  doc_number: "PO-1",
  period_id: "per1",
  party_id: "p1",
  originating_document_id: null,
  linked_document_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: "2026-01-01T00:00:00Z",
  journal_id: "j1",
  tax_status: "not_configured",
  tax_applied: false,
  lines: [
    {
      line_no: 1,
      line_kind: "accessory",
      variant_id: "v-acc",
      device_id: null,
      service_id: null,
      quantity: "2.0000",
      unit_price: "10.00",
      unit_cost: "8.00",
      line_amount: "20.00",
      memo: "",
      identity: {
        recorded_at_posting: true,
        product_name: "Case",
        variant_name: "Clear",
        sku: "QA-ACC",
        imeis: [],
        serial: null,
        serial_manufacturer_scope: null,
        service_name: null,
        base_unit_name: "Each",
        base_unit_symbol: "ea",
        stock_precision_class: "whole",
      },
    },
  ],
  journal_lines: [],
  settlements: [],
  original_on_account: "0.00",
}

function TestPostingBoundary() {
  useBlocker({
    shouldBlockFn: blockRetainedPosting,
    enableBeforeUnload: hasRetainedPosting,
    withResolver: false,
  })
  return <Outlet />
}

function renderPurchases(options?: {
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>
  initialEntry?: string
}) {
  const legacyFetch = globalThis.fetch
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      if (options?.fetchImpl) return options.fetchImpl(url, init)
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-01-15"))
      if (url.includes("/api/documents/page?")) {
        const params = new URL(url, "http://localhost").searchParams
        const scope = params.get("scope") ?? "purchases"
        const types =
          scope === "purchases"
            ? ["supplier_purchase", "customer_purchase"]
            : [scope]
        const responses = await Promise.all(
          types.map((type) =>
            legacyFetch(`/api/documents?doc_type=${type}`, init)
          )
        )
        const rows = (await Promise.all(
          responses.map((response) => response.json())
        )) as DocumentListRow[][]
        const search = (params.get("search") ?? "").toLowerCase()
        const matched = rows.flat().filter((row) => {
          const identity = (row.lines ?? [])
            .map((line) => JSON.stringify(line.identity ?? ""))
            .join(" ")
          const text = [
            row.doc_number,
            row.party_name ?? "",
            row.search_text ?? "",
            identity,
          ]
            .join(" ")
            .toLowerCase()
          const day = row.posted_at?.slice(0, 10) ?? ""
          return (
            text.includes(search) &&
            (!params.get("date_from") ||
              day >= (params.get("date_from") ?? "")) &&
            (!params.get("date_to") || day <= (params.get("date_to") ?? ""))
          )
        })
        matched.sort((left, right) =>
          (right.posted_at ?? "").localeCompare(left.posted_at ?? "")
        )
        if (params.get("oldest_first") === "true") matched.reverse()
        const offset = Number(params.get("offset") ?? 0)
        const limit = Number(params.get("limit") ?? 50)
        return json({
          rows: matched.slice(offset, offset + limit),
          has_more: matched.length > offset + limit,
        })
      }
      const originMatch = url.match(/\/api\/documents\/([^/]+)\/returns$/)
      if (originMatch) {
        const response = await legacyFetch(
          "/api/documents?doc_type=purchase_return",
          init
        )
        const rows = (await response.json()) as DocumentListRow[]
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
        <TestPostingBoundary />
      </QueryClientProvider>
    ),
  })
  const purchasesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/purchases",
    validateSearch: validatePurchasesSearch,
    component: function PurchasesFixture() {
      const search = purchasesRoute.useSearch()
      const navigate = purchasesRoute.useNavigate()
      const writeSearch = useBatchedSearchPatch<PurchasesSearch>(
        (patch) =>
          void navigate({
            search: (previous) => ({ ...previous, ...patch }),
            replace: true,
          })
      )
      return <PurchasesWorkspace search={search} onSearchChange={writeSearch} />
    },
  })
  const suppliersRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/suppliers",
    component: () => <p>Suppliers page</p>,
  })
  const customersRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/customers",
    component: () => <p>Customers page</p>,
  })
  const ordersRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/purchase-orders",
    component: () => <p>Purchase orders page</p>,
  })
  const documentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/documents/$documentId",
    component: () => <p>Document page</p>,
  })
  const awayRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/reports",
    component: () => <p>Away</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      purchasesRoute,
      documentRoute,
      awayRoute,
      suppliersRoute,
      customersRoute,
      ordersRoute,
    ]),
    history: createMemoryHistory({
      initialEntries: [options?.initialEntry ?? "/purchases"],
    }),
  })
  const renderResult = render(
    <SidebarProvider>
      <RouterProvider router={router} />
    </SidebarProvider>
  )
  return Object.assign(renderResult, { queryClient, router })
}

describe("PurchasesWorkspace", () => {
  it("C20 mounted refresh retains an inactive device on a phone and permits explicit replacement", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    const originalVariant: Variant = {
      id: "phone-a",
      product_id: "product-a",
      trim_id: null,
      trim_name: null,
      sku: "PHONE-A",
      barcode: null,
      name: "Original phone",
      tracking_mode: "serialized",
      condition_default: "new",
      required_identifier_kind: "imei",
      base_selling_price: null,
      is_active: true,
    }
    const replacementVariant: Variant = {
      ...originalVariant,
      id: "phone-b",
      product_id: "product-b",
      sku: "PHONE-B",
      name: "Replacement phone",
    }
    let currentVariants: Variant[] = [originalVariant, replacementVariant]
    const requests: { url: string; method: string }[] = []
    const posts: unknown[] = []
    const { queryClient } = renderPurchases({
      fetchImpl: async (url, init) => {
        requests.push({ url, method: init?.method ?? "GET" })
        if (url.endsWith("/api/purchases") && init?.method === "POST") {
          posts.push(
            typeof init.body === "string" ? JSON.parse(init.body) : null
          )
          return json(purchase, 201)
        }
        if (url.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        if (url.endsWith("/api/variants")) return json(currentVariants)
        if (url.endsWith("/api/catalog/unit-profiles")) return json([])
        if (url.endsWith("/api/parties"))
          return json([
            {
              id: "supplier-1",
              display_name: "Device supplier",
              is_supplier: true,
              is_customer: false,
              is_active: true,
              notes: "",
            },
          ])
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              status: "open",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.includes("/api/documents/page?"))
          return json({ rows: [], has_more: false })
        throw new Error(
          `Unexpected C20 request: ${init?.method ?? "GET"} ${url}`
        )
      },
    })
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "New purchase" })
    )
    // The only open period follows the date, so no period field shows.
    await user.click(await screen.findByRole("combobox", { name: "Supplier" }))
    await user.click(
      await screen.findByRole("option", { name: "Device supplier" })
    )
    expect(
      screen.queryByRole("combobox", { name: /period/i })
    ).not.toBeInTheDocument()
    await user.click(await screen.findByRole("combobox", { name: "Device" }))
    await user.click(
      await screen.findByRole("option", { name: "Original phone · PHONE-A" })
    )
    await user.type(screen.getByRole("textbox", { name: "Unit cost" }), "10.50")
    await user.type(screen.getByLabelText("IMEI 1"), "001234567890123")
    await user.type(screen.getByLabelText("IMEI 2"), "002234567890123")
    await user.type(
      screen.getByLabelText("Serial", { exact: true }),
      "000-SERIAL-A"
    )
    await user.type(screen.getByLabelText("Serial brand"), "Original maker")
    await user.click(screen.getByRole("button", { name: "Refurbished" }))
    async function refreshVariants(nextVariants: Variant[]) {
      const dataUpdateCount =
        queryClient.getQueryState(keys.variants)?.dataUpdateCount ?? 0
      const unitProfilesUpdateCount =
        queryClient.getQueryState(keys.catalogUnitProfiles)?.dataUpdateCount ??
        0
      currentVariants = nextVariants
      // A background refresh, as after saving a new item or refocusing.
      await act(async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: keys.variants }),
          queryClient.invalidateQueries({
            queryKey: keys.catalogUnitProfiles,
          }),
        ])
      })
      await waitFor(() => {
        for (const [queryKey, previousCount] of [
          [keys.variants, dataUpdateCount],
          [keys.catalogUnitProfiles, unitProfilesUpdateCount],
        ] as const) {
          const state = queryClient.getQueryState(queryKey)
          expect(state?.dataUpdateCount).toBeGreaterThan(previousCount)
          expect(state?.status).toBe("success")
          expect(state?.fetchStatus).toBe("idle")
        }
      })
    }
    const unavailableVariants = [
      replacementVariant,
      { ...originalVariant, is_active: false },
    ]
    await refreshVariants(unavailableVariants)
    expect(screen.getByLabelText("IMEI 1")).toHaveValue("001234567890123")
    expect(screen.getByLabelText("IMEI 2")).toHaveValue("002234567890123")
    expect(screen.getByLabelText("Serial", { exact: true })).toHaveValue(
      "000-SERIAL-A"
    )
    expect(screen.getByLabelText("Serial brand")).toHaveValue("Original maker")
    expect(screen.getByRole("textbox", { name: "Unit cost" })).toHaveValue(
      "10.50"
    )
    await waitFor(() => {
      expect(
        screen.getByRole("combobox", { name: "Device" })
      ).toHaveTextContent("Original phone · PHONE-A (unavailable)")
    })
    expect(screen.getByRole("combobox", { name: "Device" })).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(
      screen.getByRole("combobox", { name: "Device" })
    ).toHaveAccessibleDescription(
      /This device is no longer available.*Choose another device/
    )
    await user.click(screen.getByRole("button", { name: "Add device" }))
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose a device and enter a cost above zero"
    )
    // Saving without an added item shows the problem and sends nothing.
    await user.click(screen.getByRole("button", { name: "Save purchase" }))
    expect(
      screen.getByText("Add at least one device or accessory.")
    ).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    expect(requests.every((request) => request.method === "GET")).toBe(true)
    await refreshVariants([replacementVariant, originalVariant])
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Device" })
      ).toHaveTextContent("Original phone · PHONE-A")
    )
    expect(
      screen.getByRole("combobox", { name: "Device" })
    ).not.toHaveTextContent("unavailable")
    expect(screen.getByRole("combobox", { name: "Device" })).toHaveAttribute(
      "aria-invalid",
      "false"
    )
    await refreshVariants(unavailableVariants)
    await user.click(screen.getByRole("combobox", { name: "Device" }))
    await user.click(
      await screen.findByRole("option", { name: "Replacement phone · PHONE-B" })
    )
    expect(screen.getByRole("combobox", { name: "Device" })).toHaveTextContent(
      "Replacement phone · PHONE-B"
    )
    expect(
      screen.queryByText(/This device variant is unavailable/)
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Add device" }))
    expect(screen.getByText("1 device")).toBeInTheDocument()
    expect(
      screen.queryByText("Add at least one device or accessory.")
    ).not.toBeInTheDocument()
    await user.type(screen.getByLabelText("On account QAR"), "10.50")
    await user.click(screen.getByRole("button", { name: "Save purchase" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      devices: [
        {
          variant_id: "phone-b",
          condition: "refurbished",
          unit_cost: "10.50",
          identifiers: [
            { identifier_type: "imei", value: "001234567890123" },
            { identifier_type: "imei", value: "002234567890123" },
            {
              identifier_type: "serial",
              value: "000-SERIAL-A",
              manufacturer_scope: "Original maker",
            },
          ],
        },
      ],
      accessories: [],
    })
    expect(requests.filter((request) => request.method !== "GET")).toEqual([
      { url: "/api/purchases", method: "POST" },
    ])
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /saved$/ })).toHaveFocus()
    )
  })

  it("releases a rejected receive, then retains the exact retry after an unknown outcome", async () => {
    const posts: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        if (input.endsWith("/api/variants"))
          return json([
            {
              id: "phone-1",
              product_id: "product-1",
              sku: "PHONE-1",
              name: "Phone",
              tracking_mode: "serialized",
              condition_default: "new",
              required_identifier_kind: "imei",
              is_active: true,
            },
          ])
        if (input.endsWith("/api/parties"))
          return json([
            {
              id: "supplier-1",
              display_name: "Device supplier",
              is_supplier: true,
              is_customer: false,
              is_active: true,
              notes: "",
            },
          ])
        if (
          input.endsWith("/api/periods") ||
          input.endsWith("/api/periods/open")
        )
          return json([
            {
              id: "per1",
              name: "January",
              status: "open",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (input.endsWith("/api/purchases") && init?.method === "POST") {
          if (typeof init.body !== "string")
            throw new Error("Missing purchase body")
          posts.push(init.body)
          if (posts.length === 1)
            return json(
              {
                error: {
                  code: "validation_failed",
                  message: "Rejected first attempt",
                },
              },
              400
            )
          if (posts.length === 2)
            throw new TypeError("Response lost after dispatch")
          if (posts.length === 3)
            return json(
              {
                error: {
                  code: "validation_failed",
                  message: "Retry rejected",
                },
              },
              400
            )
          return json(purchase, 201)
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderPurchases()
    await user.click(
      await screen.findByRole("button", { name: "New purchase" })
    )
    await user.click(await screen.findByRole("combobox", { name: "Supplier" }))
    await user.click(
      await screen.findByRole("option", { name: "Device supplier" })
    )
    await user.click(await screen.findByRole("combobox", { name: "Device" }))
    await user.click(
      await screen.findByRole("option", { name: "Phone · PHONE-1" })
    )
    await user.type(
      screen.getAllByRole("textbox", { name: "Unit cost" })[0],
      "10"
    )
    await user.type(screen.getByLabelText("IMEI 1"), "001234567890123")
    await user.click(screen.getByRole("button", { name: "Add device" }))
    await user.type(screen.getByLabelText("On account QAR"), "10")
    await user.click(screen.getByRole("button", { name: "Save purchase" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(JSON.parse(posts[0]).period_id).toBe("per1")
    await screen.findByText(/Rejected first attempt/)
    // A definite rejection unlocks the draft and the next save is new.
    expect(screen.getByLabelText("IMEI 1")).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Save purchase" }))
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(JSON.parse(posts[1]).idempotency_key).not.toBe(
      JSON.parse(posts[0]).idempotency_key
    )
    const retry = await screen.findByRole("button", {
      name: "Try again",
    })
    // An unknown outcome locks the draft so the retry stays exact.
    expect(screen.getByLabelText("IMEI 1")).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(retry).toBeVisible()
    expect(blockRetainedPosting()).toBe(true)
    // Current prerequisites cannot rewrite or disable the retained request.
    queryClient.setQueryData(keys.periods, [])
    queryClient.setQueryData(keys.parties, [])
    await user.click(retry)
    await screen.findByText(/Retry rejected/)
    expect(screen.getByLabelText("IMEI 1")).toBeDisabled()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByRole("heading", { name: "Purchase PO-1 saved" })
    expect(posts).toHaveLength(4)
    expect(posts[2]).toBe(posts[1])
    expect(posts[3]).toBe(posts[1])
    await user.click(screen.getByRole("button", { name: "Receive another" }))
    // The next purchase starts empty, so closing it untouched never asks.
    expect(screen.getByRole("combobox", { name: "Supplier" })).toBeVisible()
    expect(
      screen.getByRole("combobox", { name: "Supplier" })
    ).not.toHaveTextContent("Device supplier")
    expect(
      screen.getByRole("combobox", { name: "Device" })
    ).not.toHaveTextContent("Phone · PHONE-1")
    expect(screen.getByText("No items yet")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "New purchase" })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.queryByRole("alertdialog", { name: "Discard unsaved changes?" })
    ).not.toBeInTheDocument()
  })

  /** A New purchase sheet with one IMEI-tracked phone to receive. */
  async function openPhonePurchase(user: ReturnType<typeof userEvent.setup>) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        if (input.endsWith("/api/variants"))
          return json([
            {
              id: "phone-1",
              product_id: "product-1",
              sku: "PHONE-1",
              name: "Phone",
              tracking_mode: "serialized",
              condition_default: "new",
              required_identifier_kind: "imei",
              is_active: true,
            },
          ])
        return json([])
      })
    )
    renderPurchases()
    await user.click(
      await screen.findByRole("button", { name: "New purchase" })
    )
    await user.click(await screen.findByRole("combobox", { name: "Device" }))
    await user.click(
      await screen.findByRole("option", { name: "Phone · PHONE-1" })
    )
  }

  async function readBoxLabel(user: ReturnType<typeof userEvent.setup>) {
    await user.click(
      screen.getByRole("button", { name: "Scan IMEI 1 with camera" })
    )
    await user.click(
      screen.getByRole("button", { name: "Read test box label" })
    )
  }

  it("fills IMEI 1, IMEI 2 and the serial from one box label read", async () => {
    const user = userEvent.setup()
    await openPhonePurchase(user)
    await readBoxLabel(user)

    expect(screen.getByLabelText("IMEI 1")).toHaveValue("490154203237518")
    expect(screen.getByLabelText("IMEI 2")).toHaveValue("356938035643809")
    expect(screen.getByLabelText("Serial")).toHaveValue("R58N12345AB")
    expect(screen.getByLabelText("IMEI 1")).toHaveFocus()
  })

  it("clears IMEI 2 when the next label read has only one IMEI", async () => {
    const user = userEvent.setup()
    await openPhonePurchase(user)
    await readBoxLabel(user)
    expect(screen.getByLabelText("IMEI 2")).toHaveValue("356938035643809")

    // A single-SIM phone's label: the earlier phone's IMEI 2 must not stay.
    box.label = [
      { kind: "imei", value: "352099001761481" },
      { kind: "barcode", value: "8806095299525" },
    ]
    await readBoxLabel(user)

    expect(screen.getByLabelText("IMEI 1")).toHaveValue("352099001761481")
    expect(screen.getByLabelText("IMEI 2")).toHaveValue("")
    // A serial-only label leaves the IMEIs alone.
    box.label = [{ kind: "serial", value: "R58N99999ZZ" }]
    await readBoxLabel(user)
    expect(screen.getByLabelText("IMEI 1")).toHaveValue("352099001761481")
    expect(screen.getByLabelText("Serial")).toHaveValue("R58N99999ZZ")
  })

  it("posts both IMEIs on one device, retains zeros and rejects repeated draft identifiers", async () => {
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        if (input.endsWith("/api/variants"))
          return json([
            {
              id: "phone-1",
              product_id: "product-1",
              sku: "PHONE-1",
              name: "Phone",
              tracking_mode: "serialized",
              condition_default: "new",
              required_identifier_kind: "imei",
              is_active: true,
            },
          ])
        if (input.endsWith("/api/parties"))
          return json([
            {
              id: "supplier-1",
              display_name: "Device supplier",
              is_supplier: true,
              is_customer: false,
              is_active: true,
              notes: "",
            },
          ])
        if (
          input.endsWith("/api/periods") ||
          input.endsWith("/api/periods/open")
        )
          return json([
            {
              id: "per1",
              name: "January",
              status: "open",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (input.endsWith("/api/purchases") && init?.method === "POST") {
          posts.push(
            typeof init.body === "string" ? JSON.parse(init.body) : null
          )
          return json(purchase, 201)
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderPurchases()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    await user.click(
      await screen.findByRole("button", { name: "New purchase" })
    )
    await user.click(await screen.findByRole("combobox", { name: "Supplier" }))
    await user.click(
      await screen.findByRole("option", { name: "Device supplier" })
    )
    await user.click(await screen.findByRole("combobox", { name: "Device" }))
    await user.click(
      await screen.findByRole("option", { name: "Phone · PHONE-1" })
    )
    await user.type(
      screen.getAllByRole("textbox", { name: "Unit cost" })[0],
      "10"
    )
    await user.type(screen.getByLabelText("IMEI 1"), "bad-barcode")
    await user.click(screen.getByRole("button", { name: "Add device" }))
    expect(
      screen.getByText(/IMEI must contain 8 to 16 digits/)
    ).toBeInTheDocument()
    await user.clear(screen.getByLabelText("IMEI 1"))
    await user.type(screen.getByLabelText("IMEI 1"), "001234567890123")
    await user.type(screen.getByLabelText("IMEI 2"), "002234567890123")
    await user.click(screen.getByRole("button", { name: "Add device" }))
    expect(screen.getByText("1 device")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Copy Device 1 IMEI 2" })
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText("IMEI 1"), "002234567890123")
    await user.click(screen.getByRole("button", { name: "Add device" }))
    expect(
      screen.getByText(/This IMEI is already in this purchase/)
    ).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    await user.type(screen.getByLabelText("On account QAR"), "10")
    await user.type(screen.getByLabelText("Note"), " Invoice 88 ")
    await user.click(screen.getByRole("button", { name: "Save purchase" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      memo: "Invoice 88",
      devices: [
        {
          variant_id: "phone-1",
          unit_cost: "10.00",
          identifiers: [
            { identifier_type: "imei", value: "001234567890123" },
            { identifier_type: "imei", value: "002234567890123" },
          ],
        },
      ],
    })
    // Stock, payables and reports are refreshed, not only the registers.
    await waitFor(() => {
      const refreshed = invalidate.mock.calls.map(
        ([filters]) => filters?.queryKey
      )
      expect(refreshed).toContainEqual(businessQueryKey(["inventory"]))
      expect(refreshed).toContainEqual(businessQueryKey(["reports"]))
      expect(refreshed).toContainEqual(businessQueryKey(["due-queue"]))
      expect(refreshed).toContainEqual(keys.parties)
    })
    // Closing after the save and reopening starts a clean purchase.
    await screen.findByRole("heading", { name: "Purchase PO-1 saved" })
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "New purchase" })
      ).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "New purchase" }))
    expect(
      await screen.findByRole("combobox", { name: "Supplier" })
    ).not.toHaveTextContent("Device supplier")
    expect(screen.getByText("No items yet")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "New purchase" })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.queryByRole("alertdialog", { name: "Discard unsaved changes?" })
    ).not.toBeInTheDocument()
  })

  it("opens a bill in its record sheet, closes back to the register and opens one named in the URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        if (input.includes("/api/documents?doc_type=supplier_purchase"))
          return json([purchase])
        if (input.endsWith("/api/documents/po1")) return json(purchase)
        return json([])
      })
    )
    const user = userEvent.setup()
    const { router } = renderPurchases()
    await user.click(await screen.findByRole("button", { name: "Show PO-1" }))
    const sheet = await screen.findByRole("dialog", { name: "PO-1" })
    expect(router.state.location.search).toMatchObject({ bill: "po1" })
    expect(within(sheet).getByText("Net total")).toBeInTheDocument()
    expect(
      within(sheet).getByRole("button", { name: "Return to supplier" })
    ).toBeEnabled()
    expect(within(sheet).getByRole("button", { name: "Print" })).toBeEnabled()
    await user.click(within(sheet).getByRole("tab", { name: "Items" }))
    expect(
      await within(sheet).findByRole("table", { name: "Purchase items" })
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty("bill")
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "PO-1" })).toBeNull()
    )

    // A bill named in the URL opens directly.
    cleanup()
    renderPurchases({ initialEntry: "/purchases?bill=po1" })
    expect(
      await screen.findByRole("dialog", { name: "PO-1" })
    ).toBeInTheDocument()
  })

  it("opens a bill on its full page when the viewer chose Full page, with Back to the register", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        if (input.includes("/api/documents?doc_type=supplier_purchase"))
          return json([purchase])
        if (input.endsWith("/api/documents/po1")) return json(purchase)
        return json([])
      })
    )
    window.localStorage.setItem("kawave.purchases.sheet-layout", "page")
    try {
      const user = userEvent.setup()
      const { router } = renderPurchases()
      await user.click(await screen.findByRole("button", { name: "Show PO-1" }))
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/documents/po1")
      )
      expect(screen.queryByRole("dialog", { name: "PO-1" })).toBeNull()
      router.history.back()
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/purchases")
      )
      expect(router.state.location.search).not.toHaveProperty("bill")
    } finally {
      window.localStorage.removeItem("kawave.purchases.sheet-layout")
    }
  })

  it("loads purchase bills past the first document page", async () => {
    const bills = Array.from({ length: 55 }, (_, index) => ({
      ...purchase,
      id: `po-${index + 1}`,
      doc_number: `PO-${String(index + 1).padStart(3, "0")}`,
      posted_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index + 1)).toISOString(),
    }))
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = String(input)
        if (url.includes("/api/documents?doc_type=supplier_purchase"))
          return json(bills)
        if (url.includes("/api/documents?doc_type=")) return json([])
        if (url.endsWith("/api/parties")) return json([])
        return json([])
      })
    )
    renderPurchases()
    expect(
      await screen.findByRole("button", { name: "Show PO-055" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Show PO-001" })
    ).not.toBeInTheDocument()
    // The pager falls back to 25 rows a page; Next steps to the older ones.
    await userEvent.click(screen.getByRole("button", { name: "Next page" }))
    expect(
      await screen.findByRole("button", { name: "Show PO-030" })
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Next page" }))
    expect(
      await screen.findByRole("button", { name: "Show PO-001" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Next page" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
  })

  it("shows a failed first page of purchases with Try again", async () => {
    let pageCalls = 0
    renderPurchases({
      fetchImpl: async (url) => {
        if (url.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        if (url.includes("/api/documents/page?")) {
          pageCalls += 1
          if (pageCalls === 1)
            return json(
              { error: { code: "internal", message: "Server unavailable" } },
              500
            )
          return json({ rows: [{ ...purchase }], has_more: false })
        }
        if (url.endsWith("/api/parties")) return json([])
        return json([])
      },
    })
    expect(
      await screen.findByText("Could not load purchases")
    ).toBeInTheDocument()
    expect(screen.queryByText("No purchases yet")).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByRole("button", { name: "Show PO-1" })
    ).toBeInTheDocument()
  })

  it("caps accessory return qty against remaining original quantity", async () => {
    const posts: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.includes("/api/documents?doc_type=supplier_purchase")) {
          return json([purchase])
        }
        if (url.includes("/api/documents?doc_type=customer_purchase")) {
          return json([])
        }
        if (url.includes("/api/documents?doc_type=purchase_return")) {
          return json([])
        }
        if (url.endsWith("/api/documents/po1")) return json(purchase)
        if (url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/catalog/unit-profiles")) return json([])
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-acc",
              product_id: "p1",
              sku: "QA-ACC",
              name: "Case",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              base_unit_id: "unit-each",
              base_unit_name: "Each",
              base_unit_symbol: "ea",
              is_active: true,
            },
          ])
        }
        if (url.includes("/api/devices")) return json([])
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/purchases/returns") && init?.method === "POST") {
          posts.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
          return json(purchase)
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderPurchases()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    await user.click(await screen.findByRole("button", { name: "Show PO-1" }))
    await user.click(
      await screen.findByRole("button", { name: "Return to supplier" })
    )
    expect(
      screen.queryByRole("button", { name: /Post.*return/ })
    ).not.toBeInTheDocument()
    expect(posts).toHaveLength(0)
    expect(await screen.findByLabelText("Original purchase")).toHaveTextContent(
      "PO-1"
    )
    expect(screen.getAllByText("2 ea left to return").length).toBeGreaterThan(0)
    await user.click(await screen.findByRole("combobox", { name: /period/i }))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    const qty = await screen.findByLabelText(/2 ea left to return/i)
    await user.type(qty, "3")
    expect(qty).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a valid quantity up to 2."
    )
    expect(posts).toHaveLength(0)
    await user.clear(qty)
    await user.type(qty, "0.5")
    expect(screen.getByRole("alert")).toHaveTextContent("Use a whole quantity")
    await user.clear(qty)
    await user.type(qty, "1")
    expect(qty).toHaveAttribute("aria-invalid", "false")
    await user.type(screen.getByLabelText("Cash QAR"), "8")
    await user.click(screen.getByRole("button", { name: "Save return" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      original_purchase_id: "po1",
      accessories: [{ variant_id: "v-acc", quantity: "1" }],
    })
    // The return changes stock and payables, so those refresh too.
    await waitFor(() => {
      const refreshed = invalidate.mock.calls.map(
        ([filters]) => filters?.queryKey
      )
      expect(refreshed).toContainEqual(businessQueryKey(["inventory"]))
      expect(refreshed).toContainEqual(businessQueryKey(["reports"]))
    })
  })

  it("selects remaining labeled devices and clears them on origin change", async () => {
    const purchaseWithDevice = {
      ...purchase,
      lines: [
        ...purchase.lines,
        {
          line_no: 2,
          line_kind: "device",
          variant_id: "v-phone",
          device_id: "dev1",
          service_id: null,
          quantity: "1",
          unit_price: "1000.00",
          unit_cost: "1000.00",
          line_amount: "1000.00",
          memo: "",
          identity: {
            recorded_at_posting: true,
            product_name: "Phone",
            variant_name: "128GB",
            sku: "QA-PHONE",
            imeis: ["111111111111111"],
            serial: null,
            serial_manufacturer_scope: null,
            service_name: null,
          },
        },
      ],
    }
    const purchase2 = {
      ...purchase,
      id: "po2",
      doc_number: "PO-2",
      lines: [],
    }
    const posts: { devices: { device_id: string }[] }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.includes("/api/documents?doc_type=supplier_purchase")) {
          return json([purchaseWithDevice, purchase2])
        }
        if (url.includes("/api/documents?doc_type=customer_purchase")) {
          return json([])
        }
        if (url.includes("/api/documents?doc_type=purchase_return")) {
          return json([])
        }
        if (url.endsWith("/api/documents/po1")) return json(purchaseWithDevice)
        if (url.endsWith("/api/documents/po2")) return json(purchase2)
        if (url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/catalog/unit-profiles")) return json([])
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-phone",
              product_id: "p1",
              sku: "QA-PHONE",
              name: "Renamed 128GB",
              tracking_mode: "serialized",
              condition_default: "new",
              required_identifier_kind: "imei",
              is_active: true,
            },
          ])
        }
        if (url.includes("/api/devices")) {
          return json([
            {
              id: "dev1",
              variant_id: "v-phone",
              condition_at_acquisition: "new",
              status: "available",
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
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/purchases/returns") && init?.method === "POST") {
          posts.push(
            (typeof init.body === "string" ? JSON.parse(init.body) : {}) as {
              devices: { device_id: string }[]
            }
          )
          return json(purchaseWithDevice)
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderPurchases()
    await user.click(await screen.findByRole("button", { name: "Show PO-1" }))
    await user.click(
      await screen.findByRole("button", { name: "Return to supplier" })
    )
    expect(await screen.findByLabelText("Original purchase")).toHaveTextContent(
      "PO-1"
    )
    // What is missing shows once Save return is pressed; nothing is saved.
    await screen.findByRole("checkbox", {
      name: /QA-PHONE Phone 128GB · 111111111111111/,
    })
    expect(screen.queryByText("Choose an open accounting period.")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Save return" }))
    expect(
      screen.getByText("Choose an open accounting period.")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Choose at least one item to return.")
    ).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    await user.click(await screen.findByRole("combobox", { name: /period/i }))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    expect(screen.queryByText("Choose an open accounting period.")).toBeNull()
    const deviceBox = await screen.findByRole("checkbox", {
      name: /QA-PHONE Phone 128GB · 111111111111111/,
    })
    await user.click(deviceBox)
    const cash = screen.getByLabelText("Cash QAR")
    await user.type(cash, "1000")
    await user.click(screen.getByLabelText("Original purchase"))
    await user.click(await screen.findByRole("option", { name: /PO-2/ }))
    expect(
      screen.queryByRole("checkbox", {
        name: /QA-PHONE Phone 128GB · 111111111111111/,
      })
    ).not.toBeInTheDocument()
    // Changing the purchase clears the refund entered for the old one.
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("")
    await user.click(screen.getByLabelText("Original purchase"))
    await user.click(await screen.findByRole("option", { name: /PO-1/ }))
    const again = await screen.findByRole("checkbox", {
      name: /QA-PHONE Phone 128GB · 111111111111111/,
    })
    expect(again).not.toBeChecked()
    await user.click(again)
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("")
    await user.type(screen.getByLabelText("Cash QAR"), "1000")
    await user.click(screen.getByRole("button", { name: "Save return" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].devices).toEqual([{ device_id: "dev1" }])
    expect(JSON.stringify(posts[0].devices)).not.toContain("111111111111111")
  })

  it("finds bills by historical identifiers and shows only origin-linked returns", async () => {
    const identifiedPurchase = {
      ...purchase,
      id: "sp10",
      doc_number: "SP-000010",
      party_id: "supplier-1",
      posted_at: "2026-09-12T08:42:00Z",
      lines: [
        {
          ...purchase.lines[0],
          line_kind: "device",
          variant_id: "phone-1",
          device_id: "device-10",
          quantity: "1.0000",
          unit_price: "6800.00",
          unit_cost: "6800.00",
          line_amount: "6800.00",
          identity: {
            recorded_at_posting: true,
            product_name: "Phone",
            variant_name: "Pro 256GB",
            sku: "PHONE-PRO",
            imeis: ["111111111111111", "222222222222222"],
            serial: "SN-HISTORICAL-10",
            serial_manufacturer_scope: "manufacturer",
            service_name: null,
          },
        },
      ],
      original_on_account: "2800.00",
    }
    const otherPurchase = {
      ...purchase,
      id: "cp11",
      doc_type: "customer_purchase",
      doc_number: "CP-000011",
      party_id: "customer-1",
      posted_at: "2026-09-11T08:42:00Z",
    }
    const linkedReturn = {
      ...purchase,
      id: "pr9",
      doc_type: "purchase_return",
      doc_number: "PR-000009",
      originating_document_id: "sp10",
      lines: [],
      original_on_account: "0.00",
    }
    const unrelatedReturn = {
      ...linkedReturn,
      id: "pr8",
      doc_number: "PR-000008",
      originating_document_id: "cp11",
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.includes("/api/documents?doc_type=supplier_purchase")) {
          return json([identifiedPurchase])
        }
        if (url.includes("/api/documents?doc_type=customer_purchase")) {
          return json([otherPurchase])
        }
        if (url.includes("/api/documents?doc_type=purchase_return")) {
          return json([linkedReturn, unrelatedReturn])
        }
        if (url.endsWith("/api/documents/sp10")) return json(identifiedPurchase)
        if (url.endsWith("/api/documents/pr9")) return json(linkedReturn)
        if (url.endsWith("/api/catalog/unit-profiles")) return json([])
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "supplier-1",
              display_name: "Gulf Mobile Trading",
              is_customer: false,
              is_supplier: true,
              notes: "",
              is_active: true,
            },
            {
              id: "customer-1",
              display_name: "Ahmed Hassan",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    const { router } = renderPurchases()

    const search = await screen.findByLabelText(
      "Search purchase, supplier, IMEI or serial"
    )
    await user.type(search, "222222222222222")
    // The search reaches the server after a debounce. Wait for that request and
    // its results first: a refresh landing after the tab click below can
    // re-render the reader and drop the click when CI is under load.
    await waitFor(() =>
      expect(
        vi
          .mocked(fetch)
          .mock.calls.some(
            ([input]) =>
              typeof input === "string" &&
              input.includes("search=222222222222222")
          )
      ).toBe(true)
    )
    expect(
      await screen.findByRole("button", { name: "Show SP-000010" })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Show CP-000011" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Show SP-000010" }))
    const sheet = await screen.findByRole("dialog", { name: "SP-000010" })
    expect(within(sheet).getByText("Credit when saved")).toBeVisible()

    await user.click(within(sheet).getByRole("tab", { name: "Serial numbers" }))
    // The tab panel renders after the click; wait for it under load.
    expect(
      await screen.findByText("Saved with the purchase · one unit · dual IMEI")
    ).toBeVisible()
    expect(screen.getByText("111111111111111")).toBeVisible()
    expect(screen.getByText("222222222222222")).toBeVisible()
    expect(screen.getByText("SN-HISTORICAL-10")).toBeVisible()

    await user.click(within(sheet).getByRole("tab", { name: "Returns" }))
    const linked = await within(sheet).findByRole("button", {
      name: "Show return PR-000009",
    })
    expect(screen.queryByText("PR-000008")).not.toBeInTheDocument()
    await user.click(linked)
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ bill: "pr9" })
    )
    expect(
      await screen.findByRole("dialog", { name: "PR-000009" })
    ).toBeInTheDocument()
  })

  it("shows what is missing on save, sends nothing and asks before discarding the draft", async () => {
    const methods: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (init?.method && init.method !== "GET") methods.push(init.method)
        if (input.endsWith("/api/transaction-date"))
          return json({
            ...foundationDateReadiness("2026-01-15"),
            can_post_historical: true,
            historical_posting_enabled: true,
          })
        const url = input
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              status: "open",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/parties"))
          return json([
            {
              id: "supplier-1",
              display_name: "Gulf Mobile Trading",
              is_supplier: true,
              is_customer: false,
              is_active: true,
              notes: "",
            },
          ])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPurchases()

    await user.click(
      await screen.findByRole("button", { name: "New purchase" })
    )
    const sheet = await screen.findByRole("dialog", { name: "New purchase" })
    // The date picker only offers dates the rules allow; it starts at today.
    expect(within(sheet).getByText("Today")).toBeInTheDocument()
    await user.click(
      within(sheet).getByRole("button", { name: "Save purchase" })
    )
    expect(
      within(sheet).getByText("Choose an active supplier.")
    ).toBeInTheDocument()
    expect(
      within(sheet).getByText("Add at least one device or accessory.")
    ).toBeInTheDocument()
    expect(
      within(sheet).getByText("The payments must add up to the purchase total.")
    ).toBeInTheDocument()
    expect(methods).toEqual([])
    await user.click(
      await within(sheet).findByRole("combobox", { name: "Supplier" })
    )
    await user.click(
      await screen.findByRole("option", { name: "Gulf Mobile Trading" })
    )
    expect(
      within(sheet).queryByText("Choose an active supplier.")
    ).not.toBeInTheDocument()

    // Closing a changed draft asks first; Keep editing keeps every value.
    const unitCosts = screen.getAllByRole("textbox", { name: "Unit cost" })
    await user.type(unitCosts[0], "123.45")
    await user.click(screen.getByRole("button", { name: "Close" }))
    const discard = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    await user.click(
      within(discard).getByRole("button", { name: "Keep editing" })
    )
    expect(
      screen.getAllByRole("textbox", { name: "Unit cost" })[0]
    ).toHaveValue("123.45")
    expect(
      screen.getByRole("combobox", { name: "Supplier" })
    ).toHaveTextContent("Gulf Mobile Trading")

    // Discard closes the sheet and the next purchase starts empty.
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "New purchase" })
      ).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "New purchase" }))
    expect(
      (await screen.findAllByRole("textbox", { name: "Unit cost" }))[0]
    ).toHaveValue("")
    expect(
      screen.getByRole("combobox", { name: "Supplier" })
    ).not.toHaveTextContent("Gulf Mobile Trading")
  })

  it("shows cashiers a read-only gate without calling the API and hides recording from an accountant without the purchase permission", async () => {
    authMock.user = { id: "cashier-1", username: "till", role: "cashier" }
    const requests: string[] = []
    renderPurchases({
      fetchImpl: async (url) => {
        requests.push(url)
        return json([])
      },
    })

    expect(
      await screen.findByText("Purchases are restricted")
    ).toBeInTheDocument()
    expect(
      screen.getByText("An owner or accountant can purchase or buy back stock.")
    ).toBeInTheDocument()
    expect(requests).toHaveLength(0)

    // An accountant without the purchase permission reads bills only.
    cleanup()
    authMock.user = {
      id: "u2",
      username: "reader",
      role: "accountant",
      capabilities: roleCapabilities("accountant", { purchase_record: false }),
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = String(input)
        if (url.includes("/api/documents?doc_type=supplier_purchase"))
          return json([purchase])
        if (url.includes("/api/documents?doc_type=customer_purchase"))
          return json([])
        if (url.includes("/api/documents?doc_type=purchase_return"))
          return json([])
        if (url.endsWith("/api/documents/po1")) return json(purchase)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPurchases()

    // Bills stay readable; recording a purchase or return is not offered.
    await user.click(await screen.findByRole("button", { name: "Show PO-1" }))
    expect(await screen.findAllByText("PO-1")).not.toHaveLength(0)
    expect(
      screen.queryByRole("button", { name: "New purchase" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Return to supplier" })
    ).not.toBeInTheDocument()
  })

  it("offers a pack transaction unit and previews exact stock before adding", async () => {
    const conversions: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = String(input)
        if (url.endsWith("/api/catalog/unit-profiles")) {
          return json([
            {
              variant_id: "v-acc",
              tracking_mode: "quantity",
              base_unit_id: "unit-each",
              base_unit_name: "Each",
              base_unit_symbol: "ea",
              stock_precision_class: "whole",
              configuration_version: 1,
              status: "configured",
              packs: [
                {
                  id: "pack-box",
                  pack_key: "pack-box",
                  version: 1,
                  variant_id: "v-acc",
                  name: "Box",
                  symbol: "box",
                  stock_numerator: "12",
                  stock_denominator: "1",
                  is_active: true,
                  superseded_by_id: null,
                },
              ],
            },
          ])
        }
        if (
          url.endsWith("/api/catalog/conversions/validate") &&
          init?.method === "POST"
        ) {
          conversions.push(
            typeof init.body === "string" ? JSON.parse(init.body) : null
          )
          return json({
            pack_version_id: "pack-box",
            transaction_quantity: "2.0000",
            stock_quantity: "24.0000",
            stock_precision_class: "whole",
          })
        }
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-acc",
              product_id: "p1",
              sku: "QA-ACC",
              name: "Case",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              base_unit_id: "unit-each",
              base_unit_name: "Each",
              base_unit_symbol: "ea",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/periods/open") || url.endsWith("/api/periods")) {
          return json([
            {
              id: "per1",
              name: "January",
              status: "open",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        }
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "supplier-1",
              display_name: "Gulf Mobile Trading",
              is_customer: false,
              is_supplier: true,
              notes: "",
              is_active: true,
            },
          ])
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPurchases()
    await user.click(
      await screen.findByRole("button", { name: "New purchase" })
    )
    await user.click(await screen.findByRole("combobox", { name: "Supplier" }))
    await user.click(
      await screen.findByRole("option", { name: "Gulf Mobile Trading" })
    )
    await user.click(screen.getByRole("tab", { name: "Accessory" }))
    expect(screen.getByRole("tab", { name: "Accessory" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await user.click(await screen.findByRole("combobox", { name: "Accessory" }))
    await user.click(
      await screen.findByRole("option", { name: /Case.* · QA-ACC$/ })
    )
    await user.click(screen.getByRole("combobox", { name: "Unit" }))
    await user.click(
      await screen.findByRole("option", { name: /Box \(box\) · 12\/1 ea/ })
    )
    const qty = screen.getByRole("textbox", { name: /Quantity/ })
    await user.clear(qty)
    await user.type(qty, "2")
    await user.type(
      screen.getByRole("textbox", { name: /Unit cost per box/ }),
      "100.00"
    )
    await user.click(screen.getByRole("button", { name: "Add accessory" }))
    await waitFor(() => expect(conversions).toHaveLength(1))
    expect(conversions[0]).toEqual({
      pack_version_id: "pack-box",
      quantity: "2",
    })
    expect(screen.getByText(/× 2 box/)).toBeInTheDocument()
  })

  it("submits packed supplier return with exact retained command", async () => {
    const packedPurchase = {
      ...purchase,
      lines: [
        {
          ...purchase.lines[0],
          quantity: "24.0000",
          unit_price: "8.33",
          unit_cost: "8.33",
          line_amount: "200.00",
          identity: {
            ...purchase.lines[0].identity,
            pack_version_id: "pack-box",
            pack_name: "Box",
            pack_symbol: "box",
            stock_numerator: "12",
            stock_denominator: "1",
            transaction_quantity: "2.0000",
            transaction_unit_cost: "100.00",
          },
        },
      ],
    }
    const posts: Record<string, unknown>[] = []
    const bodies: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = String(input)
        if (url.includes("/api/documents?doc_type=supplier_purchase")) {
          return json([packedPurchase])
        }
        if (url.includes("/api/documents?doc_type=customer_purchase")) {
          return json([])
        }
        if (url.includes("/api/documents?doc_type=purchase_return")) {
          return json([])
        }
        if (url.endsWith("/api/documents/po1")) return json(packedPurchase)
        if (url.endsWith("/api/periods/open")) {
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        }
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/catalog/unit-profiles")) return json([])
        if (url.endsWith("/api/variants")) {
          return json([
            {
              id: "v-acc",
              product_id: "p1",
              sku: "QA-ACC",
              name: "Case",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              base_unit_id: "unit-each",
              base_unit_name: "Each",
              base_unit_symbol: "ea",
              is_active: true,
            },
          ])
        }
        if (url.includes("/api/devices")) return json([])
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/purchases/returns") && init?.method === "POST") {
          if (typeof init.body !== "string")
            throw new Error("Missing return body")
          bodies.push(init.body)
          posts.push(
            (typeof init.body === "string"
              ? JSON.parse(init.body)
              : {}) as Record<string, unknown>
          )
          if (posts.length === 1) throw new TypeError("Return response lost")
          if (posts.length === 2)
            return json(
              {
                error: {
                  code: "validation_failed",
                  message: "Return rejected",
                },
              },
              400
            )
          return json(packedPurchase)
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    const { queryClient, router } = renderPurchases()
    await user.click(await screen.findByRole("button", { name: "Show PO-1" }))
    await user.click(
      await screen.findByRole("button", { name: "Return to supplier" })
    )
    await user.click(await screen.findByRole("combobox", { name: /period/i }))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    const returnQuantity = await screen.findByLabelText(/24 ea left to return/i)
    await user.type(returnQuantity, "12")
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Save return" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    const retry = await screen.findByRole("button", {
      name: "Try again",
    })
    expect(hasRetainedPosting()).toBe(true)
    void router.navigate({ to: "/reports" })
    expect(router.state.location.pathname).toBe("/purchases")
    expect(blockRetainedPosting()).toBe(true)
    // An unconfirmed save locks its entries until it is retried.
    expect(returnQuantity).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(retry).toBeVisible()
    queryClient.setQueryData(keys.openPeriods, [])
    queryClient.setQueryData(keys.document("po1"), {
      ...packedPurchase,
      lines: [],
    })
    await user.click(retry)
    await screen.findByText(/Return rejected/)
    // Still unconfirmed, so the entries stay locked for the same retry.
    expect(screen.getByLabelText("Original purchase")).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ bill: "po1" })
    )
    expect(bodies).toHaveLength(3)
    expect(bodies[1]).toBe(bodies[0])
    expect(bodies[2]).toBe(bodies[0])
    expect(hasRetainedPosting()).toBe(false)
    expect(posts[0]).toMatchObject({
      original_purchase_id: "po1",
      accessories: [{ variant_id: "v-acc", quantity: "12" }],
    })
  })
})
