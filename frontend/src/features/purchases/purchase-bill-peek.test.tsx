import { useState } from "react"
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

import type { SheetLayoutChoice } from "@/components/record-sheet-model"
import { SidebarProvider } from "@/components/ui/sidebar"
import type {
  AuthUser,
  DocumentListRow,
  DocumentView,
  Party,
} from "@/lib/types"

import { purchaseBillRowOf } from "./purchase-bill-model"
import { PurchaseBillPeek } from "./purchase-bill-peek"

const authMock = vi.hoisted(() => ({
  user: { id: "u1", username: "owner", role: "owner" } as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: authMock.user,
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

afterEach(() => {
  authMock.user = { id: "u1", username: "owner", role: "owner" } as AuthUser
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function purchase(overrides: Partial<DocumentView> = {}): DocumentView {
  return {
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
    ...overrides,
  } as DocumentView
}

const parties = [{ id: "p1", display_name: "Gulf Phones" } as Party]

const DRAWER: SheetLayoutChoice = {
  layout: "drawer",
  setLayout: () => {},
  fullPage: false,
  showMenu: true,
}

/** Serves the given documents; any other id is not found. */
function stubDocuments(documents: readonly DocumentView[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = String(input)
      if (/\/api\/documents\/[^/]+\/returns$/.test(url)) return json([])
      const match = url.match(/\/api\/documents\/([^/?]+)$/)
      if (match) {
        const found = documents.find((document) => document.id === match[1])
        return found
          ? json(found)
          : json({ error: { code: "not_found", message: "Not found" } }, 404)
      }
      return json([])
    })
  )
}

function renderPeek({
  billId,
  row,
  ids,
  onSwitch = () => {},
  onReturn,
  onClose = () => {},
}: {
  billId: string
  row?: DocumentListRow
  ids?: readonly string[]
  onSwitch?: (id: string) => void
  onReturn?: (id: string) => void
  onClose?: () => void
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  function Harness() {
    const [shown, setShown] = useState<string | undefined>(billId)
    return (
      <PurchaseBillPeek
        billId={shown}
        row={shown === row?.id ? row : undefined}
        parties={parties}
        sheetLayout={DRAWER}
        ids={ids}
        onSwitch={(id) => {
          onSwitch(id)
          setShown(id)
        }}
        onOpenBill={setShown}
        onReturn={onReturn}
        onClose={() => {
          onClose()
          setShown(undefined)
        }}
      />
    )
  }
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const pages = ["/documents/$documentId", "/suppliers", "/customers", "/money"]
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/purchases",
        component: Harness,
      }),
      ...pages.map((path) =>
        createRoute({
          getParentRoute: () => rootRoute,
          path,
          component: () => <p>Other page</p>,
        })
      ),
    ]),
    history: createMemoryHistory({ initialEntries: ["/purchases"] }),
  })
  return render(
    <SidebarProvider>
      <RouterProvider router={router} />
    </SidebarProvider>
  )
}

describe("PurchaseBillPeek", () => {
  it("opens a purchase with its number, the register's properties and its items", async () => {
    stubDocuments([purchase()])
    const user = userEvent.setup()
    renderPeek({ billId: "po1" })

    const peek = await screen.findByRole("complementary", {
      name: "PO-1, purchase page",
    })
    // A saved purchase is posted: its number only shows.
    const number = within(peek).getByLabelText("Purchase number")
    expect(number).toHaveValue("PO-1")
    expect(number).toHaveAttribute("readonly")
    const properties = within(peek).getByRole("list", {
      name: "Purchase properties",
    })
    // A purchase opened from its link looks up its supplier.
    expect(properties).toHaveTextContent("Gulf Phones")
    expect(properties).toHaveTextContent("Purchase")
    expect(properties).toHaveTextContent(/20\.00/)
    expect(
      await within(peek).findByRole("navigation", { name: "Purchase actions" })
    ).toBeInTheDocument()

    await user.click(within(peek).getByRole("tab", { name: "Items" }))
    const items = await within(peek).findByRole("table", {
      name: "Purchase items",
    })
    expect(items).toHaveTextContent("Case")
    expect(within(peek).getByText("Net total")).toBeInTheDocument()
  })

  it("starts a return from its chip and keeps the purchase's other actions under More", async () => {
    stubDocuments([purchase()])
    const onReturn = vi.fn()
    const user = userEvent.setup()
    renderPeek({ billId: "po1", onReturn })

    const peek = await screen.findByRole("complementary", {
      name: "PO-1, purchase page",
    })
    await user.click(
      await within(peek).findByRole("button", { name: "Return to supplier" })
    )
    expect(onReturn).toHaveBeenCalledWith("po1")

    await user.click(
      within(peek).getByRole("button", { name: "More for PO-1" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Open purchase page" })
    ).toHaveAttribute("href", "/documents/po1")
    expect(
      screen.getByRole("menuitem", { name: "Copy link" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Open supplier" })
    ).toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: "Undo" })).toBeInTheDocument()
  })

  it("leaves Return out of a cancelled purchase", async () => {
    stubDocuments([purchase({ reversed: true })])
    const user = userEvent.setup()
    renderPeek({ billId: "po1", onReturn: vi.fn() })

    const peek = await screen.findByRole("complementary", {
      name: "PO-1, purchase page",
    })
    expect(
      await within(peek).findByRole("navigation", { name: "Purchase actions" })
    ).toBeInTheDocument()
    expect(
      within(peek).queryByRole("button", { name: "Return to supplier" })
    ).not.toBeInTheDocument()
    await user.click(
      within(peek).getByRole("button", { name: "More for PO-1" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Copy link" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Undo" })
    ).not.toBeInTheDocument()
  })

  it("says a purchase the shop does not have was not found, and closes", async () => {
    stubDocuments([])
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderPeek({ billId: "missing", onClose })

    expect(await screen.findByText("Purchase not found")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /try again/i })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(onClose).toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.queryByText("Purchase not found")).not.toBeInTheDocument()
    )
  })
})

describe("purchaseBillRowOf", () => {
  it("reads a loaded purchase as its register row", () => {
    const row = purchaseBillRowOf(purchase(), undefined, parties)
    expect(row).toMatchObject({
      id: "po1",
      doc_number: "PO-1",
      doc_type: "supplier_purchase",
      party_name: "Gulf Phones",
      total: "20.00",
      item_count: 1,
    })
  })

  it("keeps the register row's party name and total", () => {
    const row = purchaseBillRowOf(purchase(), {
      id: "po1",
      doc_type: "supplier_purchase",
      status: "posted",
      doc_number: "PO-1",
      party_id: "p1",
      originating_document_id: null,
      posted_at: "2026-01-01T00:00:00Z",
      transaction_date: "2025-12-30",
      party_name: "Gulf Phones Trading",
      total: "18.00",
    })
    expect(row).toMatchObject({
      party_name: "Gulf Phones Trading",
      total: "18.00",
      transaction_date: "2025-12-30",
    })
  })
})
