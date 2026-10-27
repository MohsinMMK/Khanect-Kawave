import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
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
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type {
  AuthUser,
  DocumentView,
  PurchaseOrder,
  PurchaseOrderSummary,
  ReorderSuggestion,
} from "@/lib/types"
import { shopToday } from "@/lib/qatar"
import { useBatchedSearchPatch } from "@/lib/route-search"
import {
  validatePurchaseOrdersSearch,
  type PurchaseOrdersSearch,
} from "./purchase-order-search"
import { PurchaseOrdersWorkspace } from "./purchase-orders-workspace"

const authMock = vi.hoisted(() => ({
  user: { id: "owner-1", username: "owner", role: "owner" } as AuthUser,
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

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: () => null,
}))

// The camera reads a dual-SIM phone's box label, unless a test sets another.
const box = vi.hoisted(() => ({
  dualSim: [
    { kind: "imei", value: "490154203237518" },
    { kind: "imei", value: "356938035643809" },
    { kind: "barcode", value: "8806095299525" },
  ] as { kind: string; value: string }[],
  label: [] as { kind: string; value: string }[],
}))
vi.mock("@/features/sell/identifier-camera-scanner", () => ({
  IdentifierCameraScanner: ({
    onLabel,
    onOpenChange,
  }: {
    onLabel?: (codes: { kind: string; value: string }[]) => void
    onOpenChange: (open: boolean) => void
  }) => (
    <button
      type="button"
      onClick={() => {
        onLabel?.(box.label)
        onOpenChange(false)
      }}
    >
      Read test box label
    </button>
  ),
}))

beforeEach(() => {
  box.label = box.dualSim
})

afterEach(() => {
  authMock.user = { id: "owner-1", username: "owner", role: "owner" }
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function order(
  status: PurchaseOrder["status"],
  version: number
): PurchaseOrder {
  return {
    id: "order-1",
    order_number: "ORD-000001",
    supplier_id: "supplier-1",
    supplier_name: "Gulf Supplier",
    supplier_reference: "SUP-REF-17",
    status,
    version,
    memo: "Keep this draft",
    total: "20.00",
    created_at: "2026-09-19T00:00:00Z",
    updated_at: "2026-09-19T00:00:00Z",
    confirmed_at: status === "confirmed" ? "2026-09-19T01:00:00Z" : null,
    cancelled_at: status === "cancelled" ? "2026-09-19T02:00:00Z" : null,
    receipt_status: "not_received",
    receipts: [],
    lines: [
      {
        id: "line-1",
        line_no: 1,
        variant_id: "variant-1",
        product_name: "Phone",
        variant_name: "Phone 128 GB",
        sku: "PHONE-128",
        tracking_mode: "serialized",
        required_identifier_kind: "imei",
        base_unit_symbol: null,
        quantity: "2.0000",
        unit_cost: "10.00",
        line_amount: "20.00",
        received_quantity: "0.0000",
        remaining_quantity: "2.0000",
      },
    ],
  }
}

/** The register row the list endpoint returns for an order. */
function orderSummary(full: PurchaseOrder): PurchaseOrderSummary {
  return {
    id: full.id,
    order_number: full.order_number,
    supplier_id: full.supplier_id,
    supplier_name: full.supplier_name,
    supplier_reference: full.supplier_reference,
    status: full.status,
    version: full.version,
    total: full.total,
    line_count: full.lines.length,
    receipt_status: full.receipt_status,
    updated_at: full.updated_at,
  }
}

/** Whether a request is for a page of the order register. */
function isOrderPage(input: string, method = "GET") {
  return method === "GET" && input.includes("/api/purchase-orders/page")
}

/**
 * A register page from fixture rows, filtered, searched and paged the way
 * the server does it (rows stay in the order given).
 */
function orderPage(input: string, rows: PurchaseOrderSummary[]) {
  const params = new URL(input, "http://localhost").searchParams
  const status = params.get("status")
  const supplier = params.get("supplier_id")
  const words = (params.get("search") ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  const offset = Number(params.get("offset") ?? 0)
  const limit = Number(params.get("limit") ?? 50)
  const matched = rows.filter(
    (row) =>
      (!status ||
        (status === "partial"
          ? row.receipt_status === "partially_received"
          : status === "received"
            ? row.receipt_status === "fully_received"
            : row.status === status)) &&
      (!supplier || row.supplier_id === supplier) &&
      words.every((word) =>
        [row.order_number, row.supplier_name, row.supplier_reference]
          .join(" ")
          .toLowerCase()
          .includes(word)
      )
  )
  return json({
    rows: matched.slice(offset, offset + limit),
    has_more: matched.length > offset + limit,
    total: matched.length,
  })
}

function receivedOrder(received: number, version: number): PurchaseOrder {
  const current = order("confirmed", version)
  current.receipt_status =
    received === 0
      ? "not_received"
      : received === 2
        ? "fully_received"
        : "partially_received"
  current.lines[0].received_quantity = `${received}.0000`
  current.lines[0].remaining_quantity = `${2 - received}.0000`
  current.receipts = Array.from({ length: received }, (_, index) => ({
    id: `receipt-${index + 1}`,
    document_id: `document-${index + 1}`,
    document_number: `PO-RECEIPT-${index + 1}`,
    total: "10.00",
    posted_at: `2026-09-${20 + index}T00:00:00Z`,
  }))
  return current
}

function reorderSuggestion(): ReorderSuggestion {
  return {
    variant_id: "quantity-1",
    product_name: "Cable",
    variant_name: "USB-C Cable",
    sku: "CABLE-USBC",
    base_unit_symbol: "pc",
    active_pack_version_id: null,
    active_pack_name: null,
    active_pack_symbol: null,
    active_pack_stock_numerator: null,
    active_pack_stock_denominator: null,
    suggested_transaction_quantity: null,
    reorder_point: "4.0000",
    target_quantity: "8.0000",
    on_hand: "3.0000",
    outstanding_quantity: "0.0000",
    inventory_position: "3.0000",
    suggested_quantity: "5.0000",
    needs_reorder: true,
    item_eligible: true,
    item_unavailable_reason: null,
    preferred_supplier_id: "supplier-1",
    preferred_supplier_name: "Gulf Supplier",
    preferred_supplier_active: true,
    preferred_supplier_eligible: true,
  }
}

function receiptDocument(index: number): DocumentView {
  return {
    id: `document-${index}`,
    doc_type: "supplier_purchase",
    status: "posted",
    doc_number: `PO-RECEIPT-${index}`,
    period_id: "period-1",
    party_id: "supplier-1",
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: "2026-09-20T00:00:00Z",
    journal_id: `journal-${index}`,
    tax_status: "not_configured",
    tax_applied: false,
    lines: [],
    journal_lines: [],
    settlements: [],
    original_on_account: "10.00",
  }
}

function renderWorkspace(initialEntry = "/purchase-orders") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rootRoute = createRootRoute()
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: "/purchase-orders",
    validateSearch: validatePurchaseOrdersSearch,
    component: function PurchaseOrdersFixture() {
      const search = route.useSearch()
      const navigate = route.useNavigate()
      const writeSearch = useBatchedSearchPatch<PurchaseOrdersSearch>(
        (patch) =>
          void navigate({
            search: (previous) => ({ ...previous, ...patch }),
            replace: true,
          })
      )
      return (
        <QueryClientProvider client={queryClient}>
          <PurchaseOrdersWorkspace
            search={search}
            onSearchChange={writeSearch}
          />
        </QueryClientProvider>
      )
    },
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([route]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  return render(<RouterProvider router={router} />)
}

async function buildValidOrder(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", { name: "New purchase order" })
  )
  expect(
    await screen.findByRole("dialog", { name: "New purchase order" })
  ).toBeInTheDocument()
  await user.click(screen.getByRole("combobox", { name: "Supplier" }))
  await user.click(await screen.findByRole("option", { name: "Gulf Supplier" }))
  await user.click(screen.getByRole("combobox", { name: "Item 1" }))
  await user.click(
    await screen.findByRole("option", {
      name: "Galaxy A55 · Phone 128 GB · PHONE-128",
    })
  )
  await user.type(screen.getByLabelText("Unit cost"), "10")
  await user.type(screen.getByLabelText("Notes"), "Retained receiving plan")
}

function choiceResponse(input: string, method = "GET") {
  if (input.endsWith("/api/parties")) {
    return json([
      {
        id: "supplier-1",
        display_name: "Gulf Supplier",
        is_customer: false,
        is_supplier: true,
        notes: "",
        customer_group_id: null,
        customer_group_name: null,
        customer_payment_terms_days: null,
        supplier_payment_terms_days: null,
        effective_customer_payment_terms_days: 0,
        effective_supplier_payment_terms_days: 0,
        is_active: true,
      },
    ])
  }
  if (input.endsWith("/api/variants")) {
    return json([
      {
        id: "variant-1",
        product_id: "product-1",
        sku: "PHONE-128",
        barcode: null,
        name: "Phone 128 GB",
        tracking_mode: "serialized",
        condition_default: "new",
        required_identifier_kind: "imei",
        base_unit_id: null,
        base_unit_name: null,
        base_unit_symbol: null,
        base_selling_price: null,
        is_active: true,
      },
    ])
  }
  if (input.endsWith("/api/products")) {
    return json([{ id: "product-1", name: "Galaxy A55" }])
  }
  if (isOrderPage(input, method)) return orderPage(input, [])
  return null
}

const septemberPeriod = {
  id: "period-1",
  name: "September 2026",
  starts_on: "2026-09-01",
  ends_on: "2026-09-30",
}

function mockReceiptOrder(
  receiptOrder: PurchaseOrder,
  periods: unknown[] = [septemberPeriod]
) {
  const receiptBodies: unknown[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      if (isOrderPage(input, method))
        return orderPage(input, [orderSummary(receiptOrder)])
      if (input.endsWith(`/api/purchase-orders/${receiptOrder.id}`))
        return json(receiptOrder)
      if (input.endsWith("/api/periods/open")) return json(periods)
      if (
        input.endsWith(`/api/purchase-orders/${receiptOrder.id}/receipts`) &&
        method === "POST"
      ) {
        receiptBodies.push(
          typeof init?.body === "string" ? JSON.parse(init.body) : null
        )
        return json(
          {
            receipt_id: "receipt-1",
            document: receiptDocument(1),
            order: receivedOrder(1, receiptOrder.version + 1),
          },
          201
        )
      }
      return (
        choiceResponse(input, method) ??
        json({ error: { code: "not_found", message: input } }, 404)
      )
    })
  )
  return receiptBodies
}

/** Completes the receipt's period (when today's has none) and payment. */
async function completeReceipt(user: ReturnType<typeof userEvent.setup>) {
  const period = screen.queryByRole("combobox", { name: "Accounting period" })
  if (period) {
    await user.click(period)
    await user.click(
      await screen.findByRole("option", { name: "September 2026 2026-09-01" })
    )
  }
  await user.click(
    screen.getByRole("button", { name: "Owe the supplier the full amount" })
  )
}

async function openOrder(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", { name: "Show ORD-000001" })
  )
  return screen.findByRole("dialog", { name: "ORD-000001" })
}

describe("PurchaseOrdersWorkspace", () => {
  it("fills a unit's IMEI and IMEI 2 from one box label read", async () => {
    mockReceiptOrder(order("confirmed", 2))
    const user = userEvent.setup()
    renderWorkspace()
    await openOrder(user)
    await user.click(
      await screen.findByRole("button", { name: "Receive items" })
    )
    await user.type(screen.getByLabelText("Receive now"), "2")
    await user.click(
      screen.getAllByRole("button", { name: "Scan IMEI with camera" })[1]
    )
    await user.click(
      screen.getByRole("button", { name: "Read test box label" })
    )

    expect(
      screen
        .getAllByLabelText("IMEI", { exact: true })
        .map((input) => (input as HTMLInputElement).value)
    ).toEqual(["", "490154203237518"])
    expect(
      screen
        .getAllByLabelText("IMEI 2", { exact: true })
        .map((input) => (input as HTMLInputElement).value)
    ).toEqual(["", "356938035643809"])
  })

  it("clears a unit's IMEI 2 when its next label read has only one IMEI", async () => {
    mockReceiptOrder(order("confirmed", 2))
    const user = userEvent.setup()
    renderWorkspace()
    await openOrder(user)
    await user.click(
      await screen.findByRole("button", { name: "Receive items" })
    )
    await user.type(screen.getByLabelText("Receive now"), "2")
    const readLabel = async () => {
      await user.click(
        screen.getAllByRole("button", { name: "Scan IMEI with camera" })[1]
      )
      await user.click(
        screen.getByRole("button", { name: "Read test box label" })
      )
    }
    const secondImeis = () =>
      screen
        .getAllByLabelText("IMEI 2", { exact: true })
        .map((input) => (input as HTMLInputElement).value)

    await readLabel()
    expect(secondImeis()).toEqual(["", "356938035643809"])

    // A single-SIM phone's label: the earlier read's IMEI 2 must not stay.
    box.label = [
      { kind: "imei", value: "352099001761481" },
      { kind: "barcode", value: "8806095299525" },
    ]
    await readLabel()
    expect(
      screen
        .getAllByLabelText("IMEI", { exact: true })
        .map((input) => (input as HTMLInputElement).value)
    ).toEqual(["", "352099001761481"])
    expect(secondImeis()).toEqual(["", ""])
  })

  it("retains device drafts, serial scope and condition through blank and smaller counts, validating and posting only active units", async () => {
    const receiptBodies = mockReceiptOrder(order("confirmed", 2))
    const user = userEvent.setup()
    renderWorkspace()
    await openOrder(user)
    await user.click(
      await screen.findByRole("button", { name: "Receive items" })
    )
    const quantityInput = screen.getByLabelText("Receive now")
    await user.type(quantityInput, "2")
    const firstImei = "001234567890123"
    const firstSecondImei = "002234567890123"
    const secondImei = "003234567890123"
    const secondSecondImei = "004234567890123"
    await user.type(
      screen.getAllByLabelText("IMEI", { exact: true })[0],
      firstImei
    )
    await user.type(
      screen.getAllByLabelText("IMEI 2", { exact: true })[0],
      firstSecondImei
    )
    await user.type(
      screen.getAllByLabelText("IMEI", { exact: true })[1],
      secondImei
    )
    await user.type(
      screen.getAllByLabelText("IMEI 2", { exact: true })[1],
      secondSecondImei
    )
    await user.click(screen.getByRole("combobox", { name: "Unit 2 condition" }))
    await user.click(await screen.findByRole("option", { name: "Used" }))

    await user.clear(quantityInput)
    expect(
      screen.queryByLabelText("IMEI", { exact: true })
    ).not.toBeInTheDocument()
    await user.type(quantityInput, "2")
    expect(
      screen
        .getAllByLabelText("IMEI", { exact: true })
        .map((input) => (input as HTMLInputElement).value)
    ).toEqual([firstImei, secondImei])
    expect(
      screen
        .getAllByLabelText("IMEI 2", { exact: true })
        .map((input) => (input as HTMLInputElement).value)
    ).toEqual([firstSecondImei, secondSecondImei])
    expect(
      screen.getByRole("combobox", { name: "Unit 2 condition" })
    ).toHaveTextContent("Used")
    await user.clear(quantityInput)
    await user.type(quantityInput, "1")
    expect(screen.getAllByLabelText("IMEI", { exact: true })).toHaveLength(1)
    await user.clear(quantityInput)
    await user.type(quantityInput, "2")
    expect(screen.getAllByLabelText("IMEI", { exact: true })[1]).toHaveValue(
      secondImei
    )
    expect(screen.getAllByLabelText("IMEI 2", { exact: true })[1]).toHaveValue(
      secondSecondImei
    )
    expect(
      screen.getByRole("combobox", { name: "Unit 2 condition" })
    ).toHaveTextContent("Used")
    await user.clear(screen.getAllByLabelText("IMEI 2", { exact: true })[1])
    await user.type(
      screen.getAllByLabelText("IMEI 2", { exact: true })[1],
      firstImei
    )
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This IMEI is repeated in the receipt"
    )
    await user.clear(quantityInput)
    await user.type(quantityInput, "1")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    await completeReceipt(user)
    expect(screen.getAllByText("QAR 10.00").length).toBeGreaterThan(0)
    await user.click(screen.getByRole("button", { name: "Receive stock" }))
    await screen.findByText("PO-RECEIPT-1")
    expect(receiptBodies).toHaveLength(1)
    expect(receiptBodies[0]).toMatchObject({
      expected_version: 2,
      lines: [
        {
          order_line_id: "line-1",
          quantity: "1",
          devices: [
            {
              condition: "new",
              identifiers: [
                {
                  identifier_type: "imei",
                  value: firstImei,
                  manufacturer_scope: null,
                },
                {
                  identifier_type: "imei",
                  value: firstSecondImei,
                  manufacturer_scope: null,
                },
              ],
            },
          ],
        },
      ],
      settlements: [{ method: "on_account", amount: "10.00" }],
    })

    // Serial units keep their manufacturer scope and condition too.
    cleanup()
    const receiptOrder = order("confirmed", 2)
    receiptOrder.lines[0].required_identifier_kind = "serial"
    const serialBodies = mockReceiptOrder(receiptOrder)
    renderWorkspace()
    await openOrder(user)
    await user.click(
      await screen.findByRole("button", { name: "Receive items" })
    )
    const serialQuantity = screen.getByLabelText("Receive now")
    await user.type(serialQuantity, "2")
    await user.type(
      screen.getAllByLabelText("Serial", { exact: true })[0],
      "0000123"
    )
    await user.type(screen.getAllByLabelText("Manufacturer")[0], "Maker A")
    await user.type(
      screen.getAllByLabelText("Serial", { exact: true })[1],
      "0000456"
    )
    await user.type(screen.getAllByLabelText("Manufacturer")[1], "Maker B")
    await user.click(screen.getByRole("combobox", { name: "Unit 2 condition" }))
    await user.click(await screen.findByRole("option", { name: "Refurbished" }))
    await user.clear(serialQuantity)
    await user.type(serialQuantity, "1")
    await user.clear(serialQuantity)
    await user.type(serialQuantity, "2.0000")
    expect(screen.getAllByLabelText("Serial", { exact: true })[1]).toHaveValue(
      "0000456"
    )
    expect(screen.getAllByLabelText("Manufacturer")[1]).toHaveValue("Maker B")
    expect(
      screen.getByRole("combobox", { name: "Unit 2 condition" })
    ).toHaveTextContent("Refurbished")
    await user.clear(screen.getAllByLabelText("Manufacturer")[1])
    // A missing manufacturer shows once Receive stock is pressed, and
    // nothing is saved.
    await user.click(screen.getByRole("button", { name: "Receive stock" }))
    expect(screen.getByText("Enter the manufacturer.")).toBeInTheDocument()
    expect(screen.getAllByLabelText("Manufacturer")[1]).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(serialBodies).toHaveLength(0)
    await user.clear(serialQuantity)
    await user.type(serialQuantity, "1")
    expect(screen.queryByText("Enter the manufacturer.")).toBeNull()
  })

  it("shows what is missing, then omits blank and valid zero receipt lines from the posting command", async () => {
    const receiptOrder = order("confirmed", 2)
    const quantityLine = {
      ...receiptOrder.lines[0],
      tracking_mode: "quantity" as const,
      required_identifier_kind: null,
    }
    receiptOrder.lines.push(
      { ...quantityLine, id: "line-2", line_no: 2, variant_id: "quantity-2" },
      { ...quantityLine, id: "line-3", line_no: 3, variant_id: "quantity-3" }
    )
    const receiptBodies = mockReceiptOrder(receiptOrder)
    const user = userEvent.setup()
    renderWorkspace()
    await openOrder(user)
    await user.click(
      await screen.findByRole("button", { name: "Receive items" })
    )
    const [firstQuantity, secondQuantity, thirdQuantity] =
      screen.getAllByLabelText("Receive now")
    // What is missing shows once Receive stock is pressed, and nothing saves.
    const missingQuantity = "Enter a quantity to receive on at least one line."
    expect(screen.queryByText(missingQuantity)).toBeNull()
    await user.click(screen.getByRole("button", { name: "Receive stock" }))
    expect(screen.getByText(missingQuantity)).toBeInTheDocument()
    await user.type(firstQuantity, "1")
    expect(screen.queryByText(missingQuantity)).toBeNull()
    expect(screen.getByText("Enter the IMEI.")).toBeInTheDocument()
    expect(
      screen.getByText("The payments must add up to the receipt total.")
    ).toBeInTheDocument()
    expect(receiptBodies).toHaveLength(0)
    await user.type(
      screen.getByLabelText("IMEI", { exact: true }),
      "001234567890123"
    )
    await user.type(secondQuantity, "0.0000")
    expect(thirdQuantity).toHaveValue("")
    expect(secondQuantity).toHaveAttribute("aria-invalid", "false")
    expect(thirdQuantity).toHaveAttribute("aria-invalid", "false")
    await completeReceipt(user)
    await user.click(screen.getByRole("button", { name: "Receive stock" }))
    await screen.findByText("PO-RECEIPT-1")
    expect(receiptBodies).toHaveLength(1)
    expect(receiptBodies[0]).toMatchObject({
      lines: [
        {
          order_line_id: "line-1",
          quantity: "1",
          devices: [
            {
              identifiers: [
                { identifier_type: "imei", value: "001234567890123" },
              ],
            },
          ],
        },
      ],
      settlements: [{ method: "on_account", amount: "10.00" }],
    })
  })

  it("preselects the only open period that covers today", async () => {
    const receiptOrder = order("confirmed", 2)
    receiptOrder.lines[0] = {
      ...receiptOrder.lines[0],
      tracking_mode: "quantity" as const,
      required_identifier_kind: null,
    }
    const today = shopToday()
    const receiptBodies = mockReceiptOrder(receiptOrder, [
      septemberPeriod,
      { id: "period-today", name: "Today", starts_on: today, ends_on: today },
    ])
    const user = userEvent.setup()
    renderWorkspace()
    await openOrder(user)
    await user.click(
      await screen.findByRole("button", { name: "Receive items" })
    )
    await user.type(screen.getByLabelText("Receive now"), "1")
    await user.click(
      screen.getByRole("button", { name: "Owe the supplier the full amount" })
    )
    await user.click(screen.getByRole("button", { name: "Receive stock" }))
    await screen.findByText("PO-RECEIPT-1")
    expect(receiptBodies).toHaveLength(1)
    expect(receiptBodies[0]).toMatchObject({ period_id: "period-today" })
  })

  it("blocks a nonblank invalid second quantity despite another valid line, then posts exact frozen amounts after correction", async () => {
    // Above what is left, and beyond float precision.
    const invalid = "9007199254740992.0001"
    const remaining = "9007199254740992.0000"
    const receiptOrder = order("confirmed", 2)
    receiptOrder.lines = [
      {
        ...receiptOrder.lines[0],
        tracking_mode: "quantity",
        required_identifier_kind: null,
        quantity: "3.0000",
        remaining_quantity: "3.0000",
        unit_cost: "0.04",
        line_amount: "0.04",
        received_line_amount: "0.00",
        pack_version_id: "frozen-pack-1",
        pack_symbol: "box",
        transaction_quantity: "1",
        transaction_unit_cost: "0.04",
      },
      {
        ...receiptOrder.lines[0],
        id: "line-2",
        line_no: 2,
        tracking_mode: "quantity",
        required_identifier_kind: null,
        variant_id: "quantity-2",
        product_name: "Cable",
        quantity: remaining,
        remaining_quantity: remaining,
        unit_cost: "12.34",
        line_amount: "24.68",
      },
    ]
    const receiptBodies = mockReceiptOrder(receiptOrder)
    const user = userEvent.setup()
    renderWorkspace()
    await openOrder(user)
    await user.click(
      await screen.findByRole("button", { name: "Receive items" })
    )
    const [firstQuantity, secondQuantity] =
      screen.getAllByLabelText("Receive now")
    await user.type(firstQuantity, "1")
    await user.type(secondQuantity, invalid)
    expect(secondQuantity).toHaveAttribute("aria-invalid", "true")
    expect(secondQuantity).toHaveAttribute(
      "aria-describedby",
      "receipt-quantity-help-line-2 receipt-quantity-error-line-2"
    )
    expect(screen.getByRole("alert")).toHaveAttribute(
      "id",
      "receipt-quantity-error-line-2"
    )
    expect(receiptBodies).toHaveLength(0)
    await user.clear(secondQuantity)
    expect(secondQuantity).toHaveAttribute("aria-invalid", "false")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    await user.type(secondQuantity, "0.0000")
    await user.clear(secondQuantity)
    await user.type(secondQuantity, "0.5000")
    expect(secondQuantity).toHaveAttribute(
      "aria-describedby",
      "receipt-quantity-help-line-2"
    )
    await completeReceipt(user)
    expect(screen.getAllByText("QAR 6.18").length).toBeGreaterThan(0)
    await user.click(screen.getByRole("button", { name: "Receive stock" }))
    await screen.findByText("PO-RECEIPT-1")
    expect(receiptBodies).toHaveLength(1)
    expect(receiptBodies[0]).toMatchObject({
      expected_version: 2,
      lines: [
        { order_line_id: "line-1", quantity: "1" },
        { order_line_id: "line-2", quantity: "0.5000" },
      ],
      settlements: [{ method: "on_account", amount: "6.18" }],
    })
  })

  it("filters orders and opens the order sheet with its receiving history", async () => {
    const partiallyReceived = receivedOrder(1, 2)
    const summary = {
      id: partiallyReceived.id,
      order_number: partiallyReceived.order_number,
      supplier_id: partiallyReceived.supplier_id,
      supplier_name: partiallyReceived.supplier_name,
      supplier_reference: partiallyReceived.supplier_reference,
      status: partiallyReceived.status,
      version: partiallyReceived.version,
      total: partiallyReceived.total,
      line_count: partiallyReceived.lines.length,
      receipt_status: partiallyReceived.receipt_status,
      updated_at: partiallyReceived.updated_at,
    }
    vi.stubGlobal("innerWidth", 390)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        if (isOrderPage(input, method)) return orderPage(input, [summary])
        if (input.endsWith("/api/purchase-orders/order-1"))
          return json(partiallyReceived)
        const choice = choiceResponse(input, method)
        return (
          choice ?? json({ error: { code: "not_found", message: input } }, 404)
        )
      })
    )
    const user = userEvent.setup()
    renderWorkspace()

    await screen.findByRole("button", { name: "Show ORD-000001" })
    await user.click(
      screen.getByRole("button", { name: "Search purchase orders" })
    )
    await user.type(
      screen.getByRole("textbox", { name: "Search purchase orders" }),
      "missing"
    )
    expect(await screen.findByText("No matching orders")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    // An empty view is not a search miss: it has its own words and no
    // Clear filters.
    await user.click(screen.getByRole("tab", { name: "Drafts" }))
    expect(await screen.findByText("No drafts")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Clear filters" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "All orders" }))
    await screen.findByRole("button", { name: "Show ORD-000001" })

    const sheet = await openOrder(user)
    expect(await within(sheet).findByText("PO-RECEIPT-1")).toBeInTheDocument()
    expect(within(sheet).getByText("Partially received")).toBeInTheDocument()
    // A confirmed order with items still to come offers Receive, and an
    // order with receipts can no longer be cancelled.
    expect(
      within(sheet).getByRole("button", { name: "Receive items" })
    ).toBeInTheDocument()

    await user.click(within(sheet).getByRole("tab", { name: "Items" }))
    expect(within(sheet).getByText("PHONE-128")).toBeInTheDocument()
    const historyTab = within(sheet).getByRole("tab", { name: "History" })
    await user.click(historyTab)
    expect(historyTab).toHaveAttribute("aria-selected", "true")
    expect(
      within(sheet).getByText("Purchase PO-RECEIPT-1 saved")
    ).toBeInTheDocument()
    expect(
      within(sheet).getByRole("link", { name: "View purchase PO-RECEIPT-1" })
    ).toHaveAttribute("href", "/documents/document-1")
    await user.click(
      within(sheet).getByRole("button", { name: "More order actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "View purchases" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Cancel order" })
    ).not.toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    )
    await user.click(within(sheet).getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "ORD-000001" })
      ).not.toBeInTheDocument()
    )
  })

  it("pages orders from the server with its total and numbered pages", async () => {
    const orders = Array.from({ length: 60 }, (_, index) => ({
      ...orderSummary(order("confirmed", 2)),
      id: `order-${index + 1}`,
      order_number: `ORD-${String(index + 1).padStart(6, "0")}`,
    }))
    const pageUrls: URLSearchParams[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        if (isOrderPage(input, method)) {
          pageUrls.push(new URL(input, "http://localhost").searchParams)
          return orderPage(input, orders)
        }
        return (
          choiceResponse(input, method) ??
          json({ error: { code: "not_found", message: input } }, 404)
        )
      })
    )
    const user = userEvent.setup()
    renderWorkspace()

    // Without a measurable page the pager falls back to 25 rows.
    expect(
      await screen.findByRole("button", { name: "Show ORD-000025" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Show ORD-000026" })
    ).not.toBeInTheDocument()
    // The pager counts every order on the server, not only the page shown.
    expect(screen.getByText("1–25 of 60")).toBeInTheDocument()
    expect(Object.fromEntries(pageUrls[0])).toEqual({
      sort: "updated_desc",
      offset: "0",
      limit: "25",
    })

    await user.click(screen.getByRole("button", { name: "Page 3" }))
    expect(
      await screen.findByRole("button", { name: "Show ORD-000060" })
    ).toBeInTheDocument()
    expect(pageUrls.at(-1)?.get("offset")).toBe("50")
    expect(screen.getByText("51–60 of 60")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Next page" })).toHaveAttribute(
      "aria-disabled",
      "true"
    )
  })

  it("sends the view, supplier, search and sort to the server", async () => {
    const pageUrls: URLSearchParams[] = []
    const inactiveSupplier = {
      ...(await (choiceResponse("/api/parties") as Response).json())[0],
      id: "supplier-2",
      display_name: "Old Supplier",
      is_active: false,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        if (isOrderPage(input, method)) {
          pageUrls.push(new URL(input, "http://localhost").searchParams)
          return orderPage(input, [orderSummary(order("draft", 1))])
        }
        if (input.endsWith("/api/parties")) {
          const active = await (choiceResponse(input) as Response).json()
          return json([...active, inactiveSupplier])
        }
        return (
          choiceResponse(input, method) ??
          json({ error: { code: "not_found", message: input } }, 404)
        )
      })
    )
    const user = userEvent.setup()
    renderWorkspace(
      "/purchase-orders?status=draft&supplier=supplier-2&sort=total_asc&q=old"
    )

    // An inactive supplier with no loaded orders still names its filter.
    expect(await screen.findByText("No matching orders")).toBeInTheDocument()
    expect(screen.getByText("Old Supplier")).toBeInTheDocument()
    expect(Object.fromEntries(pageUrls.at(-1)!)).toEqual({
      status: "draft",
      supplier_id: "supplier-2",
      search: "old",
      sort: "total_asc",
      offset: "0",
      limit: "25",
    })

    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(
      await screen.findByRole("button", { name: "Show ORD-000001" })
    ).toBeInTheDocument()
    expect(Object.fromEntries(pageUrls.at(-1)!)).toEqual({
      status: "draft",
      sort: "total_asc",
      offset: "0",
      limit: "25",
    })
    expect(screen.getByText("1–1 of 1")).toBeInTheDocument()
  })

  it("keeps the rows and the pager of the last good page when the next page fails, and retries in the pager", async () => {
    const orders = Array.from({ length: 51 }, (_, index) => ({
      ...orderSummary(order("draft", 1)),
      id: `order-${index + 1}`,
      order_number: `ORD-${String(index + 1).padStart(6, "0")}`,
    }))
    let nextPageCalls = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        if (isOrderPage(input, method)) {
          if (input.includes("offset=25")) {
            nextPageCalls += 1
            if (nextPageCalls === 1)
              return json(
                { error: { code: "internal", message: "Server unavailable" } },
                500
              )
          }
          return orderPage(input, orders)
        }
        return (
          choiceResponse(input, method) ??
          json({ error: { code: "not_found", message: input } }, 404)
        )
      })
    )
    const user = userEvent.setup()
    renderWorkspace()

    expect(
      await screen.findByRole("button", { name: "Show ORD-000025" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Next page" }))
    expect(
      await screen.findByText("This page could not be loaded.")
    ).toBeInTheDocument()
    // The last good page and the pager stay; no alert replaces the register.
    expect(screen.queryByText("Could not load purchase orders")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Show ORD-000025" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("navigation", { name: "Purchase order pages" })
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Page 3" })).toBeEnabled()

    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByRole("button", { name: "Show ORD-000050" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("opens an order as a full page in place of the register when the viewer chose Full page", async () => {
    const order = receivedOrder(1, 2)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        if (isOrderPage(input, method))
          return orderPage(input, [orderSummary(order)])
        if (input.endsWith("/api/purchase-orders/order-1")) return json(order)
        const choice = choiceResponse(input, method)
        return (
          choice ?? json({ error: { code: "not_found", message: input } }, 404)
        )
      })
    )
    window.localStorage.setItem("kawave.purchase-orders.sheet-layout", "page")
    try {
      const user = userEvent.setup()
      renderWorkspace()
      await user.click(
        await screen.findByRole("button", { name: "Show ORD-000001" })
      )
      const page = await screen.findByRole("region", {
        name: "Purchase order",
      })
      expect(screen.queryByRole("dialog")).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Show ORD-000001" })
      ).toBeNull()
      expect(
        await within(page).findByRole("heading", {
          level: 1,
          name: "ORD-000001",
        })
      ).toBeInTheDocument()
      // Details are the left column; the sections are tabs on the right.
      expect(screen.queryByRole("tab", { name: "Details" })).toBeNull()
      expect(screen.getByRole("tab", { name: "Items" })).toBeInTheDocument()

      await user.click(within(page).getByRole("button", { name: "Back" }))
      expect(
        await screen.findByRole("button", { name: "Show ORD-000001" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("region", { name: "Purchase order" })
      ).toBeNull()
    } finally {
      window.localStorage.removeItem("kawave.purchase-orders.sheet-layout")
    }
  })

  it("edits a reorder policy and creates an explicit-cost draft from its suggestion", async () => {
    const requests: { method: string; url: string; body?: unknown }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined
        requests.push({ method, url: input, body })
        if (input.endsWith("/api/parties"))
          return choiceResponse(input, method)!
        if (input.endsWith("/api/variants")) {
          return json([
            {
              id: "quantity-1",
              product_id: "product-2",
              sku: "CABLE-USBC",
              barcode: null,
              name: "USB-C Cable",
              tracking_mode: "quantity",
              condition_default: "new",
              required_identifier_kind: null,
              base_unit_id: "unit-1",
              base_unit_name: "Piece",
              base_unit_symbol: "pc",
              base_selling_price: null,
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/reorder-planning"))
          return json([reorderSuggestion()])
        if (
          input.endsWith("/api/reorder-policies/quantity-1") &&
          method === "PUT"
        ) {
          return json(reorderSuggestion())
        }
        if (isOrderPage(input, method)) return orderPage(input, [])
        if (input.endsWith("/api/purchase-orders") && method === "POST") {
          return json(order("draft", 1), 201)
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()

    await user.click(
      await screen.findByRole("button", { name: "More purchase order actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Reorder planning" })
    )
    expect(await screen.findAllByText("5")).not.toHaveLength(0)
    await user.click(screen.getAllByRole("button", { name: "Configure" })[0])
    await user.clear(screen.getByLabelText("Reorder point"))
    await user.type(screen.getByLabelText("Reorder point"), "5")
    await user.click(screen.getByRole("button", { name: "Save rule" }))
    expect(
      requests.some(
        (request) =>
          request.method === "PUT" &&
          request.url.endsWith("/api/reorder-policies/quantity-1") &&
          (request.body as { reorder_point?: string }).reorder_point === "5"
      )
    ).toBe(true)

    await user.click(screen.getAllByRole("button", { name: "Plan order" })[0])
    expect(screen.getByLabelText("Quantity")).toHaveValue("5.0000")
    expect(screen.getByLabelText("Unit cost")).toHaveValue("")
    // A missing cost shows on its line and nothing is sent.
    await user.click(screen.getByRole("button", { name: "Save draft" }))
    expect(screen.getByText("Enter a cost above zero.")).toBeInTheDocument()
    expect(requests.some((request) => request.method === "POST")).toBe(false)
    await user.type(screen.getByLabelText("Unit cost"), "8.75")
    expect(
      screen.queryByText("Enter a cost above zero.")
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save draft" }))

    expect(
      requests.find(
        (request) =>
          request.method === "POST" &&
          request.url.endsWith("/api/purchase-orders")
      )?.body
    ).toMatchObject({
      supplier_id: "supplier-1",
      memo: "Reorder plan · CABLE-USBC",
      lines: [
        { variant_id: "quantity-1", quantity: "5.0000", unit_cost: "8.75" },
      ],
    })
  })

  it("guards an entered receipt and an in-flight receipt post", async () => {
    let releasePost: (() => void) | null = null
    const receiptOrder = order("confirmed", 2)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        if (isOrderPage(input, method))
          return orderPage(input, [orderSummary(receiptOrder)])
        if (input.endsWith(`/api/purchase-orders/${receiptOrder.id}`))
          return json(receiptOrder)
        if (input.endsWith("/api/periods/open"))
          return json([
            {
              id: "period-1",
              name: "September 2026",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
            },
          ])
        if (
          input.endsWith(`/api/purchase-orders/${receiptOrder.id}/receipts`) &&
          method === "POST"
        ) {
          await new Promise<void>((resolve) => {
            releasePost = resolve
          })
          return json(
            {
              receipt_id: "receipt-1",
              document: receiptDocument(1),
              order: receivedOrder(1, receiptOrder.version + 1),
            },
            201
          )
        }
        return (
          choiceResponse(input, method) ??
          json({ error: { code: "not_found", message: input } }, 404)
        )
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openOrder(user)
    await user.click(
      await screen.findByRole("button", { name: "Receive items" })
    )
    await user.type(screen.getByLabelText("Receive now"), "1")
    await user.keyboard("{Escape}")
    await user.click(
      await screen.findByRole("button", { name: "Keep editing" })
    )
    expect(screen.getByLabelText("Receive now")).toHaveValue("1")
    await user.keyboard("{Escape}")
    await user.click(await screen.findByRole("button", { name: "Discard" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: /^Receive / })
      ).not.toBeInTheDocument()
    )
    await user.click(
      await screen.findByRole("button", { name: "Receive items" })
    )
    expect(screen.getByLabelText("Receive now")).toHaveValue("")

    await user.type(screen.getByLabelText("Receive now"), "1")
    await user.type(
      screen.getAllByLabelText("IMEI", { exact: true })[0],
      "001234567890123"
    )
    await completeReceipt(user)
    await user.click(screen.getByRole("button", { name: "Receive stock" }))
    await waitFor(() => expect(releasePost).not.toBeNull())
    // A post in flight neither closes nor offers to discard.
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("dialog", { name: /^Receive / })
    ).toBeInTheDocument()
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull()
    releasePost!()
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: /^Receive / })
      ).not.toBeInTheDocument()
    )
  })

  it("keeps entered values on one sheet, recovers save, then confirms and cancels", async () => {
    const success = vi.spyOn(toast, "success")
    let createAttempts = 0
    const requests: { method: string; url: string; body?: unknown }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined
        requests.push({ method, url: input, body })
        if (input.endsWith("/api/parties")) {
          return json([
            {
              id: "supplier-1",
              display_name: "Gulf Supplier",
              is_customer: false,
              is_supplier: true,
              notes: "",
              customer_group_id: null,
              customer_group_name: null,
              customer_payment_terms_days: null,
              supplier_payment_terms_days: null,
              effective_customer_payment_terms_days: 0,
              effective_supplier_payment_terms_days: 0,
              is_active: true,
            },
          ])
        }
        if (input.endsWith("/api/variants")) {
          return json([
            {
              id: "variant-1",
              product_id: "product-1",
              sku: "PHONE-128",
              barcode: null,
              name: "Phone 128 GB",
              tracking_mode: "serialized",
              condition_default: "new",
              required_identifier_kind: "imei",
              base_unit_id: null,
              base_unit_name: null,
              base_unit_symbol: null,
              base_selling_price: null,
              is_active: true,
            },
          ])
        }
        if (isOrderPage(input, method)) return orderPage(input, [])
        if (input.endsWith("/api/purchase-orders") && method === "POST") {
          createAttempts += 1
          return createAttempts === 1
            ? json({ error: { code: "temporary", message: "Try again" } }, 400)
            : json(order("draft", 1), 201)
        }
        if (
          input.endsWith("/api/purchase-orders/order-1") &&
          method === "PUT"
        ) {
          return json(order("draft", 2))
        }
        if (input.endsWith("/api/purchase-orders/order-1/confirm")) {
          return json(order("confirmed", 3))
        }
        if (input.endsWith("/api/purchase-orders/order-1/cancel")) {
          return json(order("cancelled", 4))
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()

    await user.click(
      await screen.findByRole("button", { name: "New purchase order" })
    )
    await user.click(screen.getByRole("combobox", { name: "Supplier" }))
    await user.click(
      await screen.findByRole("option", { name: "Gulf Supplier" })
    )
    await user.click(screen.getByRole("combobox", { name: "Item 1" }))
    await user.click(
      await screen.findByRole("option", { name: "Phone 128 GB · PHONE-128" })
    )
    await user.clear(screen.getByLabelText("Quantity"))
    await user.type(screen.getByLabelText("Quantity"), "2")
    await user.type(screen.getByLabelText("Unit cost"), "10")
    await user.type(screen.getByLabelText("Supplier reference"), "SUP-REF-17")
    await user.type(screen.getByLabelText("Notes"), "Keep this draft")
    // The line amount and the order total show beside the lines.
    expect(screen.getAllByText("QAR 20.00")).toHaveLength(2)

    await user.click(screen.getByRole("button", { name: "Save draft" }))
    expect(await screen.findByText("Not saved")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save draft" }))
    const sheet = await screen.findByRole("dialog", { name: "ORD-000001" })
    expect(await within(sheet).findByText("Draft")).toBeInTheDocument()

    await user.click(within(sheet).getByRole("button", { name: "Edit draft" }))
    await user.click(
      await screen.findByRole("button", { name: "Confirm order" })
    )
    expect(await within(sheet).findByText("Confirmed")).toBeInTheDocument()
    expect(success).toHaveBeenCalledWith("Order confirmed.")
    success.mockRestore()
    await user.click(
      within(sheet).getByRole("button", { name: "More order actions" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Cancel order" })
    )
    // Cancelling asks first; nothing is sent until it is confirmed.
    const confirm = await screen.findByRole("alertdialog", {
      name: "Cancel order ORD-000001?",
    })
    expect(requests.some((request) => request.url.endsWith("/cancel"))).toBe(
      false
    )
    await user.click(
      within(confirm).getByRole("button", { name: "Cancel order" })
    )
    expect(await within(sheet).findByText("Cancelled")).toBeInTheDocument()

    const createBodies = requests.filter(
      (request) =>
        request.method === "POST" &&
        request.url.endsWith("/api/purchase-orders")
    )
    expect(createBodies).toHaveLength(2)
    expect(createBodies[0].body).toMatchObject({
      idempotency_key: expect.any(String),
      supplier_reference: "SUP-REF-17",
    })
    expect(createBodies[1].body).toMatchObject({
      idempotency_key: expect.any(String),
      supplier_reference: "SUP-REF-17",
    })
    expect(
      (createBodies[0].body as { idempotency_key: string }).idempotency_key
    ).toBe(
      (createBodies[1].body as { idempotency_key: string }).idempotency_key
    )
    expect(requests.some((request) => request.url.endsWith("/confirm"))).toBe(
      true
    )
    expect(requests.some((request) => request.url.endsWith("/cancel"))).toBe(
      true
    )
  })

  it("keeps cashiers out of purchase-order data", async () => {
    authMock.user = { id: "cashier-1", username: "till", role: "cashier" }
    vi.stubGlobal("fetch", vi.fn())
    renderWorkspace()

    expect(
      await screen.findByText("Purchase orders are restricted")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /An owner or accountant can view or manage orders from suppliers/
      )
    ).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("explains an inactive supplier, then refreshes a stale version without discarding entered values", async () => {
    const requests: { url: string; body?: { expected_version?: number } }[] = []
    let confirms = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const choices = choiceResponse(input, init?.method)
        if (choices) return choices
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined
        requests.push({ url: input, body })
        if (input.endsWith("/api/purchase-orders") && init?.method === "POST") {
          return json(order("draft", 1), 201)
        }
        if (input.endsWith("/api/purchase-orders/order-1/confirm")) {
          confirms += 1
          if (confirms === 1)
            return json(
              {
                error: {
                  code: "validation_failed",
                  message:
                    "That supplier is not active. Choose an active supplier.",
                },
              },
              400
            )
          return json(
            {
              error: {
                code: "conflict",
                message:
                  "This purchase order changed. Reload it and try again.",
              },
            },
            409
          )
        }
        if (
          input.endsWith("/api/purchase-orders/order-1") &&
          init?.method === "GET"
        ) {
          return json(order("draft", 2))
        }
        if (
          input.endsWith("/api/purchase-orders/order-1") &&
          init?.method === "PUT"
        ) {
          return json(order("draft", 3))
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await buildValidOrder(user)
    await user.click(screen.getByRole("button", { name: "Confirm order" }))
    expect(
      await screen.findByText("Supplier is no longer active")
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Your draft is still here.*choose an active supplier/)
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Notes")).toHaveValue(
      "Retained receiving plan"
    )
    await user.click(screen.getByRole("button", { name: "Confirm order" }))

    expect(
      await screen.findByText("Purchase order changed")
    ).toBeInTheDocument()
    expect(screen.getByText(/Your entries are still here/i)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Reload order" }))
    expect(await screen.findByLabelText("Notes")).toHaveValue(
      "Retained receiving plan"
    )
    await user.click(screen.getByRole("button", { name: "Save draft" }))
    expect(
      requests.some((request) => request.body?.expected_version === 2)
    ).toBe(true)
  })

  it("posts two serialized partial receipts and shows authoritative progress links", async () => {
    let receiptCount = 0
    const receiptBodies: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        if (
          input.endsWith("/api/purchase-orders/order-1") &&
          method === "GET"
        ) {
          return json(receivedOrder(receiptCount, 2 + receiptCount))
        }
        if (isOrderPage(input, method)) {
          return orderPage(input, [
            orderSummary(receivedOrder(receiptCount, 2 + receiptCount)),
          ])
        }
        if (input.endsWith("/api/parties"))
          return choiceResponse(input, method)!
        if (input.endsWith("/api/variants"))
          return choiceResponse(input, method)!
        if (input.endsWith("/api/periods/open")) {
          return json([
            {
              id: "period-1",
              name: "September 2026",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
            },
          ])
        }
        if (
          input.endsWith("/api/purchase-orders/order-1/receipts") &&
          method === "POST"
        ) {
          receiptCount += 1
          receiptBodies.push(
            typeof init?.body === "string" ? JSON.parse(init.body) : null
          )
          return json(
            {
              receipt_id: `receipt-${receiptCount}`,
              document: receiptDocument(receiptCount),
              order: receivedOrder(receiptCount, 2 + receiptCount),
            },
            201
          )
        }
        return json({ error: { code: "not_found", message: input } }, 404)
      })
    )
    const user = userEvent.setup()
    renderWorkspace()
    await openOrder(user)

    for (const imei of ["123456789012345", "223456789012345"]) {
      await user.click(
        await screen.findByRole("button", { name: "Receive items" })
      )
      await user.type(screen.getByLabelText("Receive now"), "1")
      await user.type(screen.getByLabelText("IMEI"), imei)
      if (receiptCount === 0) {
        await user.type(screen.getByLabelText("IMEI 2"), imei)
        expect(screen.getByRole("alert")).toHaveTextContent(
          "This IMEI is repeated in the receipt"
        )
        await user.clear(screen.getByLabelText("IMEI 2"))
        await user.type(screen.getByLabelText("IMEI 2"), "wrong-barcode")
        expect(screen.getByRole("alert")).toHaveTextContent(
          "IMEI must contain 8 to 16 digits"
        )
        await user.clear(screen.getByLabelText("IMEI 2"))
        await user.type(screen.getByLabelText("IMEI 2"), "003456789012345")
      }
      await completeReceipt(user)
      await user.click(screen.getByRole("button", { name: "Receive stock" }))
      expect(
        await screen.findByText(`PO-RECEIPT-${receiptCount}`)
      ).toBeInTheDocument()
    }

    const sheet = screen.getByRole("dialog", { name: "ORD-000001" })
    expect(within(sheet).getByText("Fully received")).toBeInTheDocument()
    expect(
      within(sheet).queryByRole("button", { name: "Receive items" })
    ).not.toBeInTheDocument()
    expect(receiptBodies).toHaveLength(2)
    expect(receiptBodies[0]).toMatchObject({
      expected_version: 2,
      lines: [
        {
          order_line_id: "line-1",
          quantity: "1",
          devices: [
            {
              identifiers: [
                { identifier_type: "imei", value: "123456789012345" },
                { identifier_type: "imei", value: "003456789012345" },
              ],
            },
          ],
        },
      ],
      settlements: [{ method: "on_account", amount: "10.00" }],
    })
    expect(receiptBodies[1]).toMatchObject({ expected_version: 3 })
  })
})
