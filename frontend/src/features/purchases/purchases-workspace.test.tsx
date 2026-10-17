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
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { PurchasesWorkspace } from "./purchases-workspace"
import type { AuthUser, DocumentListRow, Variant } from "@/lib/types"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { roleCapabilities } from "@/test/permission-fixtures"

// jsdom has no panel geometry; browser checks exercise the actual resize handle.
vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  ResizablePanel: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  ResizableHandle: () => <div />,
}))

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

const originalViewportWidth = window.innerWidth
beforeEach(() => {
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
    component: PurchasesWorkspace,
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
    ]),
    history: createMemoryHistory({ initialEntries: ["/purchases"] }),
  })
  const renderResult = render(
    <SidebarProvider>
      <RouterProvider router={router} />
    </SidebarProvider>
  )
  return Object.assign(renderResult, { queryClient, router })
}

describe("PurchasesWorkspace", () => {
  it.each([
    { viewportWidth: 1280, disappearance: "inactive" },
    { viewportWidth: 390, disappearance: "omitted" },
  ] as const)(
    "C20 mounted refresh retains an $disappearance device at $viewportWidth and permits explicit replacement",
    async ({ viewportWidth, disappearance }) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: viewportWidth,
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
      await user.click(screen.getByRole("combobox", { name: /period/i }))
      await user.click(await screen.findByRole("option", { name: /January/ }))
      await user.click(screen.getByRole("combobox", { name: "Supplier" }))
      await user.click(
        await screen.findByRole("option", { name: "Device supplier" })
      )
      await user.click(screen.getByRole("button", { name: "Continue" }))
      await user.click(await screen.findByRole("combobox", { name: "Device" }))
      await user.click(
        await screen.findByRole("option", { name: "PHONE-A Original phone" })
      )
      await user.type(
        screen.getByRole("textbox", { name: "Unit cost" }),
        "10.50"
      )
      await user.type(screen.getByLabelText("IMEI 1"), "001234567890123")
      await user.type(screen.getByLabelText("IMEI 2"), "002234567890123")
      await user.type(
        screen.getByLabelText("Serial", { exact: true }),
        "000-SERIAL-A"
      )
      await user.type(
        screen.getByLabelText("Brand the serial number belongs to"),
        "Original maker"
      )
      await user.click(screen.getByRole("button", { name: "Refurbished" }))
      async function refreshVariants(nextVariants: Variant[]) {
        const dataUpdateCount =
          queryClient.getQueryState(keys.variants)?.dataUpdateCount ?? 0
        const unitProfilesUpdateCount =
          queryClient.getQueryState(keys.catalogUnitProfiles)
            ?.dataUpdateCount ?? 0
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
      const unavailableVariants =
        disappearance === "inactive"
          ? [replacementVariant, { ...originalVariant, is_active: false }]
          : [replacementVariant]
      await refreshVariants(unavailableVariants)
      expect(screen.getByLabelText("IMEI 1")).toHaveValue("001234567890123")
      expect(screen.getByLabelText("IMEI 2")).toHaveValue("002234567890123")
      expect(screen.getByLabelText("Serial", { exact: true })).toHaveValue(
        "000-SERIAL-A"
      )
      expect(
        screen.getByLabelText("Brand the serial number belongs to")
      ).toHaveValue("Original maker")
      expect(screen.getByRole("textbox", { name: "Unit cost" })).toHaveValue(
        "10.50"
      )
      await waitFor(() => {
        expect(
          screen.getByRole("combobox", { name: "Device" })
        ).toHaveTextContent("PHONE-A Original phone (unavailable)")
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
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
      await user.click(screen.getByRole("button", { name: "Continue" }))
      expect(
        screen.queryByRole("button", { name: "Save purchase" })
      ).not.toBeInTheDocument()
      expect(posts).toHaveLength(0)
      expect(requests.every((request) => request.method === "GET")).toBe(true)
      await refreshVariants([replacementVariant, originalVariant])
      await waitFor(() =>
        expect(
          screen.getByRole("combobox", { name: "Device" })
        ).toHaveTextContent("PHONE-A Original phone")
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
        await screen.findByRole("option", { name: "PHONE-B Replacement phone" })
      )
      expect(
        screen.getByRole("combobox", { name: "Device" })
      ).toHaveTextContent("PHONE-B Replacement phone")
      expect(
        screen.queryByText(/This device variant is unavailable/)
      ).not.toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: "Add device" }))
      expect(screen.getByText("1 device")).toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: "Continue" }))
      await user.type(screen.getByLabelText("On account QAR"), "10.50")
      await user.click(screen.getByRole("button", { name: "Continue" }))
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
    }
  )

  it.each([false, true])(
    "retains exact receive retry and releases only initial rejection (%s)",
    async (initialRejection) => {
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
            if (posts.length === 1) {
              if (initialRejection)
                return json(
                  {
                    error: {
                      code: "validation_failed",
                      message: "Rejected first attempt",
                    },
                  },
                  400
                )
              throw new TypeError("Response lost after dispatch")
            }
            if (!initialRejection && posts.length === 2)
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
      await user.click(screen.getByRole("combobox", { name: "Supplier" }))
      await user.click(
        await screen.findByRole("option", { name: "Device supplier" })
      )
      await user.click(screen.getByRole("button", { name: "Continue" }))
      await user.click(await screen.findByRole("combobox", { name: "Device" }))
      await user.click(
        await screen.findByRole("option", { name: "PHONE-1 Phone" })
      )
      await user.type(
        screen.getAllByRole("textbox", { name: "Unit cost" })[0],
        "10"
      )
      await user.type(screen.getByLabelText("IMEI 1"), "001234567890123")
      await user.click(screen.getByRole("button", { name: "Add device" }))
      await user.click(screen.getByRole("button", { name: "Continue" }))
      await user.type(screen.getByLabelText("On account QAR"), "10")
      await user.click(screen.getByRole("button", { name: "Continue" }))
      expect(
        screen.getByRole("region", { name: "Check before saving" })
      ).toHaveTextContent("January")
      queryClient.setQueryData(keys.periods, [
        {
          id: "per2",
          name: "Replacement",
          status: "open",
          starts_on: "2026-01-01",
          ends_on: "2026-01-31",
        },
      ])
      await user.click(screen.getByRole("button", { name: "Save purchase" }))
      expect(JSON.parse(posts[0]).period_id).toBe("per1")
      if (initialRejection) {
        await screen.findByText(/Rejected first attempt/)
        expect(screen.getByRole("button", { name: "Back" })).toBeEnabled()
        await user.click(screen.getByRole("button", { name: "Save purchase" }))
        await screen.findByRole("heading", { name: "Purchase PO-1 saved" })
        expect(JSON.parse(posts[1]).idempotency_key).not.toBe(
          JSON.parse(posts[0]).idempotency_key
        )
      } else {
        const retry = await screen.findByRole("button", {
          name: "Try again",
        })
        expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
        await user.click(screen.getByRole("button", { name: "Close" }))
        expect(retry).toBeVisible()
        expect(blockRetainedPosting()).toBe(true)
        // Current prerequisites cannot rewrite or disable the retained request.
        queryClient.setQueryData(keys.periods, [])
        queryClient.setQueryData(keys.parties, [])
        await user.click(retry)
        await screen.findByText(/Retry rejected/)
        expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
        expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
        await user.click(screen.getByRole("button", { name: "Try again" }))
        await screen.findByRole("heading", { name: "Purchase PO-1 saved" })
        expect(posts).toHaveLength(3)
        expect(posts[1]).toBe(posts[0])
        expect(posts[2]).toBe(posts[0])
      }
      await user.click(screen.getByRole("button", { name: "Receive another" }))
      expect(screen.getByRole("heading", { name: /^Source$/ })).toBeVisible()
    }
  )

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
    await user.click(screen.getByRole("combobox", { name: /period/i }))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByRole("combobox", { name: "Supplier" }))
    await user.click(
      await screen.findByRole("option", { name: "Device supplier" })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByRole("combobox", { name: "Device" }))
    await user.click(
      await screen.findByRole("option", { name: "PHONE-1 Phone" })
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
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("On account QAR"), "10")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Save purchase" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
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
  })

  it("expands and closes a bill reader without losing its tab or selected bill", async () => {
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
    renderPurchases()
    await user.click(
      await screen.findByRole("tab", { name: "IMEI / serial numbers" })
    )
    await user.click(screen.getByRole("button", { name: "Show details" }))
    expect(
      screen.queryByRole("region", { name: "purchases bill list" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("tab", { name: "IMEI / serial numbers" })
    ).toHaveAttribute("aria-selected", "true")
    await user.click(screen.getByRole("button", { name: "Show purchase list" }))
    expect(screen.getByRole("button", { name: "View PO-1" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(
      screen.getByRole("tab", { name: "IMEI / serial numbers" })
    ).toHaveAttribute("aria-selected", "true")
    await user.click(screen.getByRole("button", { name: "Hide details" }))
    expect(
      screen.queryByRole("region", { name: "Purchase PO-1" })
    ).not.toBeInTheDocument()
    const selectedBill = screen.getByRole("button", { name: "View PO-1" })
    await waitFor(() => expect(selectedBill).toHaveFocus())
    await user.click(selectedBill)
    expect(
      screen.getByRole("region", { name: "Purchase PO-1" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("tab", { name: "IMEI / serial numbers" })
    ).toHaveAttribute("aria-selected", "true")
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
      await screen.findByRole("button", { name: "View PO-055" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "View PO-001" })
    ).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Load more" }))
    expect(
      await screen.findByRole("button", { name: "View PO-001" })
    ).toBeInTheDocument()
  })

  it("labels a CSV download as loaded bills when more pages remain", async () => {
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
        return json([])
      })
    )
    // jsdom has no object URLs; restore whatever the environment provides.
    const objectUrlDescriptors = {
      createObjectURL: Object.getOwnPropertyDescriptor(URL, "createObjectURL"),
      revokeObjectURL: Object.getOwnPropertyDescriptor(URL, "revokeObjectURL"),
    }
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:bills"),
    })
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    })
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined)
    const notice = vi.spyOn(toast, "message")
    const user = userEvent.setup()
    try {
      renderPurchases()
      await screen.findByRole("button", { name: "View PO-055" })
      await user.click(
        screen.getByRole("button", { name: "More purchase actions" })
      )
      await user.click(
        await screen.findByRole("menuitem", { name: "Download CSV" })
      )
      expect(anchorClick).toHaveBeenCalledTimes(1)
      expect(notice).toHaveBeenCalledWith("Downloaded 50 loaded purchases", {
        description:
          "There are more purchases. Load more before downloading to include them.",
      })

      await user.click(screen.getByRole("button", { name: "Load more" }))
      await screen.findByRole("button", { name: "View PO-001" })
      notice.mockClear()
      await user.click(
        screen.getByRole("button", { name: "More purchase actions" })
      )
      await user.click(
        await screen.findByRole("menuitem", { name: "Download CSV" })
      )
      expect(anchorClick).toHaveBeenCalledTimes(2)
      expect(notice).not.toHaveBeenCalled()
    } finally {
      notice.mockRestore()
      anchorClick.mockRestore()
      for (const [name, descriptor] of Object.entries(objectUrlDescriptors)) {
        if (descriptor) Object.defineProperty(URL, name, descriptor)
        else Reflect.deleteProperty(URL, name)
      }
    }
  })

  it("keeps the filtered bill actions in the header menu", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = String(input)
        if (url.includes("/api/documents?doc_type=supplier_purchase")) {
          return json([purchase])
        }
        if (url.includes("/api/documents?doc_type=")) return json([])
        if (url.endsWith("/api/documents/po1")) return json(purchase)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPurchases()
    await screen.findByRole("button", { name: "View PO-1" })

    const actions = screen.getByRole("button", {
      name: "More purchase actions",
    })
    expect(screen.queryByText("Sort: Oldest first")).not.toBeInTheDocument()
    await user.click(actions)
    expect(await screen.findByText("1 bill")).toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: "Download CSV" })).toBeEnabled()
    expect(
      screen.getByRole("menuitem", { name: "Purchase orders" })
    ).toBeEnabled()
    // The active order is the disabled choice.
    expect(
      screen.getByRole("menuitem", { name: "Newest first" })
    ).toHaveAttribute("aria-disabled", "true")

    await user.click(screen.getByRole("menuitem", { name: "Oldest first" }))
    await waitFor(() =>
      expect(actions).toHaveAttribute("aria-expanded", "false")
    )
    await user.click(actions)
    expect(
      await screen.findByRole("menuitem", { name: "Oldest first" })
    ).toHaveAttribute("aria-disabled", "true")
    await user.keyboard("{Escape}")

    await user.type(
      screen.getByRole("textbox", {
        name: "Search purchase, supplier, IMEI or serial",
      }),
      "missing bill"
    )
    await user.click(actions)
    expect(await screen.findByText("0 bills")).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Download CSV" })
    ).toHaveAttribute("aria-disabled", "true")
  })

  it("groups bills by Qatar date and opens a linked return from its purchase", async () => {
    const linkedReturn = {
      ...purchase,
      id: "return-1",
      doc_type: "purchase_return",
      doc_number: "PR-1",
      originating_document_id: "po1",
      posted_at: "2026-01-02T00:00:00Z",
      lines: [],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = String(input)
        if (url.includes("/api/documents?doc_type=supplier_purchase")) {
          return json([purchase])
        }
        if (url.includes("/api/documents?doc_type=customer_purchase")) {
          return json([])
        }
        if (url.includes("/api/documents?doc_type=purchase_return")) {
          return json([linkedReturn])
        }
        if (url.endsWith("/api/documents/po1")) return json(purchase)
        if (url.endsWith("/api/documents/return-1")) return json(linkedReturn)
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPurchases()

    expect(
      await screen.findByRole("region", { name: "1 January 2026" })
    ).toContainElement(screen.getByRole("button", { name: "View PO-1" }))
    await user.click(
      await screen.findByRole("link", { name: "View return PR-1" })
    )
    expect(await screen.findByText("Document page")).toBeInTheDocument()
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
    await user.click(await screen.findByRole("button", { name: "View PO-1" }))
    await user.click(
      await screen.findByRole("button", { name: "Return to supplier" })
    )
    expect(
      screen.queryByRole("button", { name: /Post.*return/ })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(posts).toHaveLength(0)
    expect(await screen.findByLabelText("Original purchase")).toHaveTextContent(
      "PO-1"
    )
    const help = screen.getByRole("button", {
      name: "About returns to suppliers",
    })
    await user.click(help)
    expect(
      await screen.findByRole("dialog", { name: "About returns to suppliers" })
    ).toHaveTextContent("Devices must still be available")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(help).toHaveFocus())
    expect(screen.getAllByText("Remaining 2.0000 ea").length).toBeGreaterThan(0)
    await user.click(await screen.findByRole("combobox", { name: /period/i }))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    const qty = await screen.findByLabelText(/remaining 2.0000/i)
    await user.type(qty, "3")
    expect(qty).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("alert")).toHaveTextContent("up to 2.0000")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(posts).toHaveLength(0)
    await user.clear(qty)
    await user.type(qty, "0.5")
    expect(screen.getByRole("alert")).toHaveTextContent("Use a whole quantity")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.clear(qty)
    await user.type(qty, "1")
    expect(qty).toHaveAttribute("aria-invalid", "false")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "8")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(
      screen.getAllByRole("button", { name: "Save return to supplier" })[0]
    )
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
    await user.click(await screen.findByRole("button", { name: "View PO-1" }))
    await user.click(
      await screen.findByRole("button", { name: "Return to supplier" })
    )
    expect(await screen.findByLabelText("Original purchase")).toHaveTextContent(
      "PO-1"
    )
    await user.click(await screen.findByRole("combobox", { name: /period/i }))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    const deviceBox = await screen.findByRole("checkbox", {
      name: /QA-PHONE Phone 128GB · 111111111111111/,
    })
    await user.click(deviceBox)
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const cash = screen.getByLabelText("Cash QAR")
    await user.type(cash, "1000")
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByLabelText("Original purchase"))
    await user.click(await screen.findByRole("option", { name: /PO-2/ }))
    expect(
      screen.queryByRole("checkbox", {
        name: /QA-PHONE Phone 128GB · 111111111111111/,
      })
    ).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Cash QAR")).not.toBeInTheDocument()
    await user.click(screen.getByLabelText("Original purchase"))
    await user.click(await screen.findByRole("option", { name: /PO-1/ }))
    const again = await screen.findByRole("checkbox", {
      name: /QA-PHONE Phone 128GB · 111111111111111/,
    })
    expect(again).not.toBeChecked()
    await user.click(again)
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("")
    await user.type(screen.getByLabelText("Cash QAR"), "1000")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(
      screen.getAllByRole("button", { name: "Save return to supplier" })[0]
    )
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
    renderPurchases()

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
      await screen.findByRole("button", { name: "View SP-000010" })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "View CP-000011" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Credit from supplier")).toBeVisible()
    expect(
      screen.getByText("Amount when saved; not the current balance.")
    ).toBeVisible()

    await user.click(screen.getByRole("tab", { name: "IMEI / serial numbers" }))
    // The tab panel renders after the click; wait for it under load.
    expect(
      await screen.findByText("Saved with the purchase · one unit · dual IMEI")
    ).toBeVisible()
    expect(screen.getByText("111111111111111")).toBeVisible()
    expect(screen.getByText("222222222222222")).toBeVisible()
    expect(screen.getByText("SN-HISTORICAL-10")).toBeVisible()

    await user.click(screen.getByRole("tab", { name: "Related returns" }))
    expect((await screen.findAllByText("PR-000009")).length).toBeGreaterThan(0)
    expect(screen.queryByText("PR-000008")).not.toBeInTheDocument()
  })

  it("retains an in-progress purchase draft when staff return to the bill reader", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/auth/me")) return json({})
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
    // The sheet focuses its first field, the accounting period.
    await waitFor(() =>
      expect(
        within(sheet).getByRole("combobox", { name: /period/i })
      ).toHaveFocus()
    )
    expect(
      screen.queryByRole("textbox", { name: "Unit cost" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("combobox", { name: /period/i }))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByRole("combobox", { name: "Supplier" }))
    await user.click(
      await screen.findByRole("option", { name: "Gulf Mobile Trading" })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const unitCosts = screen.getAllByRole("textbox", { name: "Unit cost" })
    await user.type(unitCosts[0], "123.45")
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "New purchase" })
      ).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "New purchase" }))

    expect(
      screen.getAllByRole("textbox", { name: "Unit cost" })[0]
    ).toHaveValue("123.45")
  })

  it("blocks the Source step while the transaction date is invalid", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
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
    await user.click(screen.getByRole("combobox", { name: /period/i }))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByRole("combobox", { name: "Supplier" }))
    await user.click(
      await screen.findByRole("option", { name: "Gulf Mobile Trading" })
    )
    // Period and party are chosen and today is the valid default date.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    // A future date fails date validity, so Source blocks here instead of
    // deferring the failure to the Payment step.
    fireEvent.change(screen.getByLabelText(/^(Transaction date|Date)$/), {
      target: { value: "2026-03-01" },
    })
    expect(
      await screen.findByText("The date cannot be in the future.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/^(Transaction date|Date)$/), {
      target: { value: "" },
    })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
  })

  it("shows cashiers a read-only gate without calling the API", async () => {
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
  })

  it("hides purchase recording from an accountant without the purchase permission", async () => {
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
    await user.click(await screen.findByRole("button", { name: "View PO-1" }))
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
    await user.click(screen.getByRole("combobox", { name: /period/i }))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByRole("combobox", { name: "Supplier" }))
    await user.click(
      await screen.findByRole("option", { name: "Gulf Mobile Trading" })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("tab", { name: "Accessory" }))
    expect(screen.getByRole("tab", { name: "Accessory" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await user.click(await screen.findByRole("combobox", { name: "Accessory" }))
    await user.click(await screen.findByRole("option", { name: /QA-ACC Case/ }))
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

  it.each(["success", "unknown", "rejected"] as const)(
    "submits packed supplier return with exact retained command (%s)",
    async (outcome) => {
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
          if (
            url.endsWith("/api/purchases/returns") &&
            init?.method === "POST"
          ) {
            if (typeof init.body !== "string")
              throw new Error("Missing return body")
            bodies.push(init.body)
            posts.push(
              (typeof init.body === "string"
                ? JSON.parse(init.body)
                : {}) as Record<string, unknown>
            )
            if (outcome === "unknown" && posts.length === 1)
              throw new TypeError("Return response lost")
            if (
              (outcome === "unknown" && posts.length === 2) ||
              (outcome === "rejected" && posts.length === 1)
            )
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
      await user.click(await screen.findByRole("button", { name: "View PO-1" }))
      await user.click(
        await screen.findByRole("button", { name: "Return to supplier" })
      )
      await user.click(await screen.findByRole("combobox", { name: /period/i }))
      await user.click(await screen.findByRole("option", { name: /January/ }))
      await user.type(await screen.findByLabelText(/remaining 24.0000/i), "12")
      await user.click(screen.getByRole("button", { name: "Continue" }))
      await user.type(screen.getByLabelText("Cash QAR"), "100")
      await user.click(screen.getByRole("button", { name: "Continue" }))
      expect(
        screen.getByRole("region", { name: "Check before saving" })
      ).toHaveTextContent("January")
      await user.click(
        screen.getByRole("button", { name: "Save return to supplier" })
      )
      await waitFor(() => expect(posts).toHaveLength(1))
      if (outcome === "unknown") {
        const retry = await screen.findByRole("button", {
          name: "Try again",
        })
        expect(hasRetainedPosting()).toBe(true)
        void router.navigate({ to: "/reports" })
        expect(router.state.location.pathname).toBe("/purchases")
        expect(blockRetainedPosting()).toBe(true)
        expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
        await user.click(screen.getByRole("button", { name: "Close" }))
        expect(retry).toBeVisible()
        queryClient.setQueryData(keys.openPeriods, [])
        queryClient.setQueryData(keys.document("po1"), {
          ...packedPurchase,
          lines: [],
        })
        await user.click(retry)
        await screen.findByText(/Return rejected/)
        expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
        expect(
          screen.getByRole("region", { name: "Check before saving" })
        ).toHaveTextContent("January")
        await user.click(screen.getByRole("button", { name: "Try again" }))
        await screen.findByText("Document page")
        expect(bodies).toHaveLength(3)
        expect(bodies[1]).toBe(bodies[0])
        expect(bodies[2]).toBe(bodies[0])
        expect(hasRetainedPosting()).toBe(false)
      } else if (outcome === "rejected") {
        await screen.findByText(/Return rejected/)
        expect(blockRetainedPosting()).toBe(false)
        expect(screen.getByRole("button", { name: "Back" })).toBeEnabled()
        await user.click(
          screen.getByRole("button", { name: "Save return to supplier" })
        )
        await screen.findByText("Document page")
        expect(posts[1].idempotency_key).not.toBe(posts[0].idempotency_key)
      }
      expect(posts[0]).toMatchObject({
        original_purchase_id: "po1",
        accessories: [{ variant_id: "v-acc", quantity: "12" }],
      })
    }
  )

  it("closes the mobile bill drawer before focusing the contextual return", async () => {
    const originalWidth = window.innerWidth
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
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
        return json([])
      })
    )
    const user = userEvent.setup()
    try {
      renderPurchases()
      await user.click(await screen.findByRole("button", { name: "View PO-1" }))
      expect(screen.getByRole("dialog")).toBeVisible()
      await user.click(
        screen.getByRole("button", { name: "Return to supplier" })
      )

      const sheet = await screen.findByRole("dialog", {
        name: "Supplier return",
      })
      await waitFor(() =>
        expect(screen.getAllByRole("dialog")).toEqual([sheet])
      )
      // A contextual return preselects the purchase and focuses the first
      // field, the accounting period.
      await waitFor(() =>
        expect(
          within(sheet).getByRole("combobox", { name: /period/i })
        ).toHaveFocus()
      )
      expect(
        screen.queryByRole("textbox", {
          name: "Search purchase, supplier, IMEI or serial",
        })
      ).not.toBeInTheDocument()
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalWidth,
      })
    }
  })

  it("prints the full bill independently of the selected receipt tab", async () => {
    const printable = {
      ...purchase,
      lines: [
        {
          ...purchase.lines[0],
          line_kind: "device",
          device_id: "device-print",
          quantity: "1.0000",
          unit_cost: "20.00",
          line_amount: "20.00",
          identity: {
            recorded_at_posting: true,
            product_name: "Print phone",
            variant_name: "128GB",
            sku: "PRINT-128",
            imeis: ["351234567890123", "351234567890124"],
            serial: "PRINT-SERIAL",
            serial_manufacturer_scope: "manufacturer",
            service_name: null,
          },
        },
      ],
      settlements: [
        {
          id: "settlement-print",
          method: "bank_transfer",
          amount: "15.00",
          terminal_reference: null,
          cash_session_id: null,
        },
      ],
      original_on_account: "5.00",
    }
    const linkedReturn = {
      ...purchase,
      id: "return-print",
      doc_type: "purchase_return",
      doc_number: "PR-PRINT",
      originating_document_id: "po1",
      lines: [],
    }
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.includes("/api/documents?doc_type=supplier_purchase")) {
          return json([printable])
        }
        if (url.includes("/api/documents?doc_type=customer_purchase")) {
          return json([])
        }
        if (url.includes("/api/documents?doc_type=purchase_return")) {
          return json([linkedReturn])
        }
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/catalog/unit-profiles")) return json([])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderPurchases()

    await user.click(
      await screen.findByRole("tab", { name: "Related returns" })
    )
    await user.click(screen.getByRole("button", { name: "Print" }))

    expect(print).toHaveBeenCalledOnce()
    const printableReceipt = document.querySelector(".purchase-print-receipt")
    expect(printableReceipt).toHaveTextContent("Line total")
    expect(printableReceipt).toHaveTextContent("Paid to supplier")
    expect(printableReceipt).toHaveTextContent("Original on-account amount")
    expect(printableReceipt).toHaveTextContent("351234567890123")
    expect(printableReceipt).toHaveTextContent("351234567890124")
    expect(printableReceipt).toHaveTextContent("PRINT-SERIAL")
  })

  it("explicit purchase selection shows unavailable instead of substituting another bill", async () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => {
      const minimum = query.match(/min-width:\s*(\d+)px/)
      return {
        matches: minimum ? 1280 >= Number(minimum[1]) : false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      } as MediaQueryList
    }) as typeof window.matchMedia
    try {
      expect(window.innerWidth).toBeGreaterThanOrEqual(1280)
      expect(window.matchMedia("(min-width: 1280px)").matches).toBe(true)
      const billDoc = (id: string, docNumber: string, postedAt: string) => ({
        ...purchase,
        id,
        doc_number: docNumber,
        doc_type: "supplier_purchase",
        status: "posted",
        party_id: "supplier-1",
        party_name: "Gulf Mobile Trading",
        posted_at: postedAt,
      })
      const minuteStamp = (minute: number) =>
        `2026-01-01T00:${String(minute).padStart(2, "0")}:00Z`
      const middleRows = Array.from({ length: 48 }, (_, index) =>
        billDoc(
          `po-m-${index}`,
          `PO-M-${String(index).padStart(2, "0")}`,
          minuteStamp(index + 1)
        )
      )
      const rowB = billDoc("po-b", "PO-B-FIRST", minuteStamp(49))
      const rowA = billDoc("po-a", "PO-A-LAST", minuteStamp(0))
      const rowC = billDoc("po-c", "PO-C-NEWER", minuteStamp(50))
      const initialComplete = [rowB, ...middleRows, rowA]
      const refreshedComplete = [rowC, rowB, ...middleRows, rowA]
      expect(initialComplete).toHaveLength(50)
      expect(refreshedComplete).toHaveLength(51)
      expect(refreshedComplete.findIndex((row) => row.id === "po-a")).toBe(50)
      const docsById = new Map<string, ReturnType<typeof billDoc>>()
      for (const row of [...initialComplete, rowC]) docsById.set(row.id, row)
      expect(docsById.has("po-a")).toBe(true)
      expect(Array.isArray(docsById.get("po-a")?.lines)).toBe(true)
      expect(Array.isArray(docsById.get("po-b")?.lines)).toBe(true)
      expect(Array.isArray(docsById.get("po-c")?.lines)).toBe(true)
      let phase = 0
      const requests: { method: string; url: string }[] = []
      const pageParams: Record<string, string | null>[] = []
      const allowedPageKeys = [
        "scope",
        "search",
        "date_from",
        "date_to",
        "oldest_first",
        "offset",
        "limit",
      ]
      const normalizePageParams = (url: string) => {
        const params = new URL(url, "http://localhost").searchParams
        params.forEach((_, key) => {
          if (!allowedPageKeys.includes(key))
            throw new Error(`unsupported page param: ${key}`)
        })
        return {
          scope: params.get("scope"),
          search: params.get("search") ?? "",
          date_from: params.get("date_from"),
          date_to: params.get("date_to"),
          oldest_first: params.get("oldest_first"),
          offset: params.get("offset"),
          limit: params.get("limit"),
        }
      }
      const expectedPageParams = {
        scope: "purchases",
        search: "",
        date_from: null,
        date_to: null,
        oldest_first: "false",
        offset: "0",
        limit: "50",
      }
      const servePage = (url: string) => {
        pageParams.push(normalizePageParams(url))
        const whole = phase === 0 ? initialComplete : refreshedComplete
        const ordered = [...whole].sort((left, right) =>
          (right.posted_at ?? "").localeCompare(left.posted_at ?? "")
        )
        const offset = Number(pageParams[pageParams.length - 1].offset ?? 0)
        const limit = Number(pageParams[pageParams.length - 1].limit ?? 50)
        return json({
          rows: ordered.slice(offset, offset + limit),
          has_more: whole.length > offset + limit,
        })
      }
      const { queryClient } = renderPurchases({
        fetchImpl: async (url: string, init?: RequestInit) => {
          const method = init?.method ?? "GET"
          requests.push({ method, url })
          if (method !== "GET")
            return json(
              { error: { code: "method_not_allowed", message: url } },
              405
            )
          if (url.endsWith("/api/transaction-date"))
            return json(foundationDateReadiness("2026-01-15"))
          if (url.includes("/api/documents/page?")) return servePage(url)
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
          if (url.endsWith("/api/variants")) return json([])
          if (url.endsWith("/api/catalog/unit-profiles")) return json([])
          if (url.includes("/api/devices")) return json([])
          if (url.endsWith("/api/cash-sessions")) return json([])
          const returnsMatch = url.match(/\/api\/documents\/([^/]+)\/returns$/)
          if (returnsMatch) return json([])
          const detailMatch = url.match(/\/api\/documents\/([^/?]+)$/)
          if (detailMatch && docsById.has(detailMatch[1]))
            return json(docsById.get(detailMatch[1]))
          if (url.includes("/api/documents?doc_type=supplier_purchase"))
            return json(phase === 0 ? initialComplete : refreshedComplete)
          if (url.includes("/api/documents?doc_type=")) return json([])
          return json({ error: { code: "not_found", message: url } }, 404)
        },
      })
      const detailGets = (id: string) =>
        requests.filter((entry) => entry.url.endsWith(`/api/documents/${id}`))
      const returnsGets = (id: string) =>
        requests.filter((entry) =>
          entry.url.endsWith(`/api/documents/${id}/returns`)
        )
      const cachedDocument = (id: string) => {
        const entry = queryClient
          .getQueryCache()
          .getAll()
          .find(
            (candidate) =>
              Array.isArray(candidate.queryKey) &&
              candidate.queryKey.includes("one") &&
              candidate.queryKey.includes(id)
          )
        return entry?.state.data as
          | { id?: string; lines?: unknown[] }
          | undefined
      }
      const user = userEvent.setup()
      await screen.findByRole("button", { name: "View PO-B-FIRST" })
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase PO-B-FIRST" })
        ).toBeInTheDocument()
      })
      expect(
        screen.getByRole("button", { name: "View PO-B-FIRST" })
      ).toHaveAttribute("aria-pressed", "true")
      await waitFor(() => {
        expect(detailGets("po-b").length).toBeGreaterThan(0)
        expect(returnsGets("po-b").length).toBeGreaterThan(0)
      })
      await waitFor(() => {
        expect(cachedDocument("po-b")?.id).toBe("po-b")
      })
      expect(Array.isArray(cachedDocument("po-b")?.lines)).toBe(true)
      expect(pageParams.length).toBeGreaterThan(0)
      expect(pageParams[0]).toEqual(expectedPageParams)
      const initialParams = pageParams[0]
      await user.click(screen.getByRole("button", { name: "View PO-A-LAST" }))
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase PO-A-LAST" })
        ).toBeInTheDocument()
      })
      expect(
        screen.getByRole("button", { name: "View PO-A-LAST" })
      ).toHaveAttribute("aria-pressed", "true")
      await waitFor(() => {
        expect(detailGets("po-a").length).toBeGreaterThan(0)
        expect(returnsGets("po-a").length).toBeGreaterThan(0)
      })
      await waitFor(() => {
        expect(cachedDocument("po-a")?.id).toBe("po-a")
      })
      const pageKey = queryClient
        .getQueryCache()
        .getAll()
        .map((entry) => entry.queryKey)
        .find((key) => Array.isArray(key) && key.includes("pages"))
      expect(pageKey).toBeDefined()
      const activePageKey = pageKey as readonly unknown[]
      phase = 1
      await queryClient.invalidateQueries({ queryKey: activePageKey })
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase unavailable" })
        ).toBeInTheDocument()
      })
      expect(
        screen.queryByRole("region", { name: /^Bill PO-/ })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Return to supplier" })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "View PO-B-FIRST" })
      ).toHaveAttribute("aria-pressed", "false")
      expect(
        screen.getByRole("button", { name: "View PO-C-NEWER" })
      ).toHaveAttribute("aria-pressed", "false")
      expect(detailGets("po-c")).toHaveLength(0)
      expect(returnsGets("po-c")).toHaveLength(0)
      expect(docsById.has("po-a")).toBe(true)
      await user.click(screen.getByRole("button", { name: "Load more" }))
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase PO-A-LAST" })
        ).toBeInTheDocument()
      })
      expect(
        screen.getByRole("button", { name: "View PO-A-LAST" })
      ).toHaveAttribute("aria-pressed", "true")
      await waitFor(() => {
        expect(cachedDocument("po-a")?.id).toBe("po-a")
      })
      await user.click(screen.getByRole("button", { name: "View PO-C-NEWER" }))
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase PO-C-NEWER" })
        ).toBeInTheDocument()
      })
      expect(
        screen.getByRole("button", { name: "View PO-C-NEWER" })
      ).toHaveAttribute("aria-pressed", "true")
      await waitFor(() => {
        expect(detailGets("po-c").length).toBeGreaterThan(0)
        expect(returnsGets("po-c").length).toBeGreaterThan(0)
      })
      await waitFor(() => {
        expect(cachedDocument("po-c")?.id).toBe("po-c")
      })
      expect(Array.isArray(cachedDocument("po-c")?.lines)).toBe(true)
      const loadMoreEntry = pageParams.find((params) => params.offset === "50")
      expect(loadMoreEntry).toEqual({ ...initialParams, offset: "50" })
      for (const params of pageParams) {
        if (params.offset === "50")
          expect(params).toEqual({ ...initialParams, offset: "50" })
        else expect(params).toEqual(initialParams)
      }
      await user.click(
        screen.getByRole("button", { name: "Return to supplier" })
      )
      const origin = await screen.findByLabelText("Original purchase")
      expect(origin).toHaveTextContent("PO-C-NEWER")
      expect(origin).not.toHaveTextContent("PO-A-LAST")
      expect(requests.length).toBeGreaterThan(0)
      expect(requests.every((entry) => entry.method === "GET")).toBe(true)
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })

  it("explicit purchase selection keeps null first-row default deliberate after refresh", async () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) =>
      ({
        matches: query.includes("min-width")
          ? 1280 >= Number(query.match(/min-width:\s*(\d+)px/)?.[1] ?? 9999)
          : false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia
    try {
      const bill = (id: string, docNumber: string, postedAt: string) => ({
        ...purchase,
        id,
        doc_number: docNumber,
        doc_type: "supplier_purchase",
        status: "posted",
        party_id: "supplier-1",
        party_name: "Gulf Mobile Trading",
        posted_at: postedAt,
      })
      const rows0 = [
        bill("po-g1b", "PO-G1-B", "2026-01-02T00:00:00Z"),
        bill("po-g1a", "PO-G1-A", "2026-01-01T00:00:00Z"),
      ]
      const rows1 = [
        bill("po-g1c", "PO-G1-C", "2026-01-03T00:00:00Z"),
        ...rows0,
      ]
      const docsById = new Map(rows1.map((row) => [row.id, row] as const))
      let phase = 0
      const requests: { method: string; url: string }[] = []
      const { queryClient } = renderPurchases({
        fetchImpl: async (url: string, init?: RequestInit) => {
          const method = init?.method ?? "GET"
          requests.push({ method, url })
          if (method !== "GET")
            return json(
              { error: { code: "method_not_allowed", message: url } },
              405
            )
          if (url.endsWith("/api/transaction-date"))
            return json(foundationDateReadiness("2026-01-15"))
          if (url.includes("/api/documents/page?")) {
            const params = new URL(url, "http://localhost").searchParams
            const whole = phase === 0 ? rows0 : rows1
            const ordered = [...whole].sort((left, right) =>
              (right.posted_at ?? "").localeCompare(left.posted_at ?? "")
            )
            const offset = Number(params.get("offset") ?? 0)
            const limit = Number(params.get("limit") ?? 50)
            return json({
              rows: ordered.slice(offset, offset + limit),
              has_more: whole.length > offset + limit,
            })
          }
          if (url.endsWith("/api/parties")) return json([])
          if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
            return json([])
          if (url.endsWith("/api/variants")) return json([])
          if (url.endsWith("/api/catalog/unit-profiles")) return json([])
          if (url.includes("/api/devices")) return json([])
          if (url.endsWith("/api/cash-sessions")) return json([])
          if (/\/api\/documents\/[^/]+\/returns$/.test(url)) return json([])
          const detailMatch = url.match(/\/api\/documents\/([^/?]+)$/)
          if (detailMatch && docsById.has(detailMatch[1]))
            return json(docsById.get(detailMatch[1]))
          if (url.includes("/api/documents?doc_type=")) return json([])
          return json({ error: { code: "not_found", message: url } }, 404)
        },
      })
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase PO-G1-B" })
        ).toBeInTheDocument()
      })
      expect(
        screen.getByRole("button", { name: "View PO-G1-B" })
      ).toHaveAttribute("aria-pressed", "true")
      const pageKey = queryClient
        .getQueryCache()
        .getAll()
        .map((entry) => entry.queryKey)
        .find((key) => Array.isArray(key) && key.includes("pages"))
      expect(pageKey).toBeDefined()
      phase = 1
      await queryClient.invalidateQueries({
        queryKey: pageKey as readonly unknown[],
      })
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase PO-G1-C" })
        ).toBeInTheDocument()
      })
      expect(
        screen.getByRole("button", { name: "View PO-G1-C" })
      ).toHaveAttribute("aria-pressed", "true")
      expect(
        screen.queryByRole("region", { name: "Purchase unavailable" })
      ).not.toBeInTheDocument()
      expect(requests.every((entry) => entry.method === "GET")).toBe(true)
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })

  it("explicit purchase selection survives reorder while still loaded", async () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) =>
      ({
        matches: query.includes("min-width")
          ? 1280 >= Number(query.match(/min-width:\s*(\d+)px/)?.[1] ?? 9999)
          : false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia
    try {
      const bill = (id: string, docNumber: string, postedAt: string) => ({
        ...purchase,
        id,
        doc_number: docNumber,
        doc_type: "supplier_purchase",
        status: "posted",
        party_id: "supplier-1",
        party_name: "Gulf Mobile Trading",
        posted_at: postedAt,
      })
      const rowX = bill("po-g2x", "PO-G2-X", "2026-01-03T00:00:00Z")
      const rowA = bill("po-g2a", "PO-G2-A", "2026-01-02T00:00:00Z")
      const rowY = bill("po-g2y", "PO-G2-Y", "2026-01-01T00:00:00Z")
      const rowZ = bill("po-g2z", "PO-G2-Z", "2026-01-04T00:00:00Z")
      const rows0 = [rowX, rowA, rowY]
      const rows1 = [rowZ, rowX, rowA, rowY]
      const docsById = new Map(rows1.map((row) => [row.id, row] as const))
      let phase = 0
      const requests: { method: string; url: string }[] = []
      const { queryClient } = renderPurchases({
        fetchImpl: async (url: string, init?: RequestInit) => {
          const method = init?.method ?? "GET"
          requests.push({ method, url })
          if (method !== "GET")
            return json(
              { error: { code: "method_not_allowed", message: url } },
              405
            )
          if (url.endsWith("/api/transaction-date"))
            return json(foundationDateReadiness("2026-01-15"))
          if (url.includes("/api/documents/page?")) {
            const params = new URL(url, "http://localhost").searchParams
            const whole = phase === 0 ? rows0 : rows1
            const ordered = [...whole].sort((left, right) =>
              (right.posted_at ?? "").localeCompare(left.posted_at ?? "")
            )
            const offset = Number(params.get("offset") ?? 0)
            const limit = Number(params.get("limit") ?? 50)
            return json({
              rows: ordered.slice(offset, offset + limit),
              has_more: whole.length > offset + limit,
            })
          }
          if (url.endsWith("/api/parties")) return json([])
          if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
            return json([])
          if (url.endsWith("/api/variants")) return json([])
          if (url.endsWith("/api/catalog/unit-profiles")) return json([])
          if (url.includes("/api/devices")) return json([])
          if (url.endsWith("/api/cash-sessions")) return json([])
          if (/\/api\/documents\/[^/]+\/returns$/.test(url)) return json([])
          const detailMatch = url.match(/\/api\/documents\/([^/?]+)$/)
          if (detailMatch && docsById.has(detailMatch[1]))
            return json(docsById.get(detailMatch[1]))
          if (url.includes("/api/documents?doc_type=")) return json([])
          return json({ error: { code: "not_found", message: url } }, 404)
        },
      })
      const user = userEvent.setup()
      await user.click(
        await screen.findByRole("button", { name: "View PO-G2-A" })
      )
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase PO-G2-A" })
        ).toBeInTheDocument()
      })
      const pageKey = queryClient
        .getQueryCache()
        .getAll()
        .map((entry) => entry.queryKey)
        .find((key) => Array.isArray(key) && key.includes("pages"))
      expect(pageKey).toBeDefined()
      phase = 1
      await queryClient.invalidateQueries({
        queryKey: pageKey as readonly unknown[],
      })
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "View PO-G2-Z" })
        ).toBeInTheDocument()
      })
      expect(
        screen.getByRole("region", { name: "Purchase PO-G2-A" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "View PO-G2-A" })
      ).toHaveAttribute("aria-pressed", "true")
      expect(
        screen.getByRole("button", { name: "View PO-G2-Z" })
      ).toHaveAttribute("aria-pressed", "false")
      expect(
        screen.queryByRole("region", { name: "Purchase unavailable" })
      ).not.toBeInTheDocument()
      expect(requests.every((entry) => entry.method === "GET")).toBe(true)
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })

  it("explicit purchase selection opens no substitute sheet on phones", async () => {
    const originalWidth = window.innerWidth
    const originalMatchMedia = window.matchMedia
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    })
    window.matchMedia = (() =>
      ({
        matches: false,
        media: "",
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia
    try {
      const bill = (id: string, docNumber: string, postedAt: string) => ({
        ...purchase,
        id,
        doc_number: docNumber,
        doc_type: "supplier_purchase",
        status: "posted",
        party_id: "supplier-1",
        party_name: "Gulf Mobile Trading",
        posted_at: postedAt,
      })
      const rows0 = [
        bill("po-g3b", "PO-G3-B", "2026-01-02T00:00:00Z"),
        bill("po-g3a", "PO-G3-A", "2026-01-01T00:00:00Z"),
      ]
      const rows1 = [
        bill("po-g3c", "PO-G3-C", "2026-01-03T00:00:00Z"),
        bill("po-g3b", "PO-G3-B", "2026-01-02T00:00:00Z"),
      ]
      const docsById = new Map(
        [...rows0, ...rows1].map((row) => [row.id, row] as const)
      )
      let phase = 0
      const requests: { method: string; url: string }[] = []
      const { queryClient } = renderPurchases({
        fetchImpl: async (url: string, init?: RequestInit) => {
          const method = init?.method ?? "GET"
          requests.push({ method, url })
          if (method !== "GET")
            return json(
              { error: { code: "method_not_allowed", message: url } },
              405
            )
          if (url.endsWith("/api/transaction-date"))
            return json(foundationDateReadiness("2026-01-15"))
          if (url.includes("/api/documents/page?")) {
            const params = new URL(url, "http://localhost").searchParams
            const whole = phase === 0 ? rows0 : rows1
            const ordered = [...whole].sort((left, right) =>
              (right.posted_at ?? "").localeCompare(left.posted_at ?? "")
            )
            const offset = Number(params.get("offset") ?? 0)
            const limit = Number(params.get("limit") ?? 50)
            return json({
              rows: ordered.slice(offset, offset + limit),
              has_more: whole.length > offset + limit,
            })
          }
          if (url.endsWith("/api/parties")) return json([])
          if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
            return json([])
          if (url.endsWith("/api/variants")) return json([])
          if (url.endsWith("/api/catalog/unit-profiles")) return json([])
          if (url.includes("/api/devices")) return json([])
          if (url.endsWith("/api/cash-sessions")) return json([])
          if (/\/api\/documents\/[^/]+\/returns$/.test(url)) return json([])
          const detailMatch = url.match(/\/api\/documents\/([^/?]+)$/)
          if (detailMatch && docsById.has(detailMatch[1]))
            return json(docsById.get(detailMatch[1]))
          if (url.includes("/api/documents?doc_type=")) return json([])
          return json({ error: { code: "not_found", message: url } }, 404)
        },
      })
      const user = userEvent.setup()
      await user.click(
        await screen.findByRole("button", { name: "View PO-G3-A" })
      )
      expect(await screen.findByRole("dialog")).toBeVisible()
      const pageKey = queryClient
        .getQueryCache()
        .getAll()
        .map((entry) => entry.queryKey)
        .find((key) => Array.isArray(key) && key.includes("pages"))
      expect(pageKey).toBeDefined()
      phase = 1
      await queryClient.invalidateQueries({
        queryKey: pageKey as readonly unknown[],
      })
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      })
      expect(
        screen.queryByRole("button", { name: "View PO-G3-A" })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "View PO-G3-C" })
      ).toBeInTheDocument()
      // The bill returning on a later refresh must not reopen the sheet
      // without a fresh tap.
      phase = 0
      await queryClient.invalidateQueries({
        queryKey: pageKey as readonly unknown[],
      })
      expect(
        await screen.findByRole("button", { name: "View PO-G3-A" })
      ).toBeInTheDocument()
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      expect(requests.every((entry) => entry.method === "GET")).toBe(true)
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalWidth,
      })
      window.matchMedia = originalMatchMedia
    }
  })

  it("explicit purchase selection expanded omission recovers through list controls", async () => {
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) =>
      ({
        matches: query.includes("min-width")
          ? 1280 >= Number(query.match(/min-width:\s*(\d+)px/)?.[1] ?? 9999)
          : false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia
    try {
      expect(window.innerWidth).toBeGreaterThanOrEqual(1280)
      const bill = (id: string, docNumber: string, postedAt: string) => ({
        ...purchase,
        id,
        doc_number: docNumber,
        doc_type: "supplier_purchase",
        status: "posted",
        party_id: "supplier-1",
        party_name: "Gulf Mobile Trading",
        posted_at: postedAt,
      })
      const middleRows = Array.from({ length: 48 }, (_, index) =>
        bill(
          `po-h-${index}`,
          `PO-H-${String(index).padStart(2, "0")}`,
          `2026-01-01T00:${String(index + 1).padStart(2, "0")}:00Z`
        )
      )
      const rowB = bill("po-hb", "PO-H-B", "2026-01-01T00:49:00Z")
      const rowA = bill("po-ha", "PO-H-A", "2026-01-01T00:00:00Z")
      const rowC = bill("po-hc", "PO-H-C", "2026-01-01T00:50:00Z")
      const initialComplete = [rowB, ...middleRows, rowA]
      const omittedComplete = [rowC, rowB, ...middleRows, rowA]
      const omittedRetainedComplete = [rowC, rowB, ...middleRows]
      const docsById = new Map(
        [...initialComplete, rowC].map((row) => [row.id, row] as const)
      )
      let phase = 0
      const requests: { method: string; url: string }[] = []
      const pageParams: Record<string, string | null>[] = []
      const { queryClient } = renderPurchases({
        fetchImpl: async (url: string, init?: RequestInit) => {
          const method = init?.method ?? "GET"
          requests.push({ method, url })
          if (method !== "GET")
            return json(
              { error: { code: "method_not_allowed", message: url } },
              405
            )
          if (url.endsWith("/api/transaction-date"))
            return json(foundationDateReadiness("2026-01-15"))
          if (url.includes("/api/documents/page?")) {
            const params = new URL(url, "http://localhost").searchParams
            pageParams.push({
              scope: params.get("scope"),
              search: params.get("search") ?? "",
              date_from: params.get("date_from"),
              date_to: params.get("date_to"),
              oldest_first: params.get("oldest_first"),
              offset: params.get("offset"),
              limit: params.get("limit"),
            })
            const whole =
              phase === 0
                ? initialComplete
                : phase === 2
                  ? omittedRetainedComplete
                  : omittedComplete
            const ordered = [...whole].sort((left, right) =>
              (right.posted_at ?? "").localeCompare(left.posted_at ?? "")
            )
            const offset = Number(params.get("offset") ?? 0)
            const limit = Number(params.get("limit") ?? 50)
            return json({
              rows: ordered.slice(offset, offset + limit),
              has_more: whole.length > offset + limit,
            })
          }
          if (url.endsWith("/api/parties")) return json([])
          if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
            return json([])
          if (url.endsWith("/api/variants")) return json([])
          if (url.endsWith("/api/catalog/unit-profiles")) return json([])
          if (url.includes("/api/devices")) return json([])
          if (url.endsWith("/api/cash-sessions")) return json([])
          if (/\/api\/documents\/[^/]+\/returns$/.test(url)) return json([])
          const detailMatch = url.match(/\/api\/documents\/([^/?]+)$/)
          if (detailMatch && docsById.has(detailMatch[1]))
            return json(docsById.get(detailMatch[1]))
          if (url.includes("/api/documents?doc_type=")) return json([])
          return json({ error: { code: "not_found", message: url } }, 404)
        },
      })
      const initialParams = {
        scope: "purchases",
        search: "",
        date_from: null,
        date_to: null,
        oldest_first: "false",
        offset: "0",
        limit: "50",
      }
      const user = userEvent.setup()
      await user.click(
        await screen.findByRole("button", { name: "View PO-H-A" })
      )
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase PO-H-A" })
        ).toBeInTheDocument()
      })
      await user.click(screen.getByRole("button", { name: "Show details" }))
      await waitFor(() => {
        expect(
          screen.queryByRole("button", { name: "View PO-H-B" })
        ).not.toBeInTheDocument()
      })
      const pageKey = queryClient
        .getQueryCache()
        .getAll()
        .map((entry) => entry.queryKey)
        .find((key) => Array.isArray(key) && key.includes("pages"))
      expect(pageKey).toBeDefined()
      const activePageKey = pageKey as readonly unknown[]
      phase = 1
      await queryClient.invalidateQueries({ queryKey: activePageKey })
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase unavailable" })
        ).toBeInTheDocument()
      })
      expect(
        screen.getByRole("button", { name: "Show purchase list" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Hide details" })
      ).toBeInTheDocument()
      await user.click(
        screen.getByRole("button", { name: "Show purchase list" })
      )
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "View PO-H-B" })
        ).toBeInTheDocument()
      })
      expect(
        screen.getByRole("button", { name: "View PO-H-C" })
      ).toHaveAttribute("aria-pressed", "false")
      expect(
        screen.getByRole("button", { name: "View PO-H-B" })
      ).toHaveAttribute("aria-pressed", "false")
      expect(
        screen.getByRole("button", { name: "Load more" })
      ).toBeInTheDocument()
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "Show details" })
        ).toHaveFocus()
      })
      await user.click(screen.getByRole("button", { name: "Load more" }))
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase PO-H-A" })
        ).toBeInTheDocument()
      })
      expect(
        screen.getByRole("button", { name: "View PO-H-A" })
      ).toHaveAttribute("aria-pressed", "true")
      phase = 2
      await queryClient.invalidateQueries({ queryKey: activePageKey })
      await waitFor(() => {
        expect(
          screen.getByRole("region", { name: "Purchase unavailable" })
        ).toBeInTheDocument()
      })
      await user.click(screen.getByRole("button", { name: "Hide details" }))
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "View PO-H-C" })
        ).toHaveFocus()
      })
      expect(
        screen.queryByRole("region", { name: "Purchase unavailable" })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "View PO-H-C" })
      ).toHaveAttribute("aria-pressed", "false")
      expect(
        screen.queryByRole("button", { name: "View PO-H-A" })
      ).not.toBeInTheDocument()
      const loadMoreEntry = pageParams.find((params) => params.offset === "50")
      expect(loadMoreEntry).toEqual({ ...initialParams, offset: "50" })
      for (const params of pageParams) {
        if (params.offset === "50")
          expect(params).toEqual({ ...initialParams, offset: "50" })
        else expect(params).toEqual(initialParams)
      }
      expect(requests.every((entry) => entry.method === "GET")).toBe(true)
    } finally {
      window.matchMedia = originalMatchMedia
    }
  })
})
