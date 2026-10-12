import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser, DocumentView } from "@/lib/types"
import { roleCapabilities } from "@/test/permission-fixtures"
import { DocumentDeliveryPanel } from "./document-delivery-panel"
import { DocumentPage } from "./document-page"

const OWNER = {
  id: "owner-1",
  username: "owner",
  role: "owner",
  capabilities: [],
} as unknown as AuthUser

const authMock = vi.hoisted(() => ({ user: null as AuthUser | null }))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: authMock.user ?? OWNER }),
}))

afterEach(() => {
  authMock.user = null
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const purchase: DocumentView = {
  id: "doc-1",
  doc_type: "supplier_purchase",
  status: "posted",
  doc_number: "PO-1",
  period_id: "period-1",
  party_id: null,
  originating_document_id: null,
  linked_document_id: null,
  sales_work_item_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: "2026-10-08T08:00:00Z",
  journal_id: null,
  tax_status: "not_applicable",
  tax_applied: false,
  lines: [],
  journal_lines: [],
  settlements: [],
  original_on_account: "0.00",
}

function renderDocument(shown: DocumentView = purchase) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (url.endsWith("/api/documents/doc-1")) return json(shown)
      if (url.endsWith("/api/documents/doc-1/balances"))
        return json({ balances: [] })
      return json([])
    })
  )
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const appRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "/_app",
    component: () => <Outlet />,
  })
  const documentRoute = createRoute({
    getParentRoute: () => appRoute,
    path: "documents/$documentId",
    component: DocumentPage,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([appRoute.addChildren([documentRoute])]),
    history: createMemoryHistory({ initialEntries: ["/documents/doc-1"] }),
  })
  render(<RouterProvider router={router} />)
}

describe("DocumentPage plain words", () => {
  it("explains reversals without technical copy", async () => {
    const user = userEvent.setup()
    renderDocument()
    await screen.findByRole("heading", { name: "PO-1" })
    expect(screen.queryByText("Server truth")).toBeNull()
    await user.click(
      await screen.findByRole("button", { name: "More document actions" })
    )
    await user.click(await screen.findByRole("menuitem", { name: "Undo" }))
    const sheet = await screen.findByRole("dialog", { name: "Undo PO-1" })
    expect(sheet).toHaveTextContent("What happens")
    expect(sheet).not.toHaveTextContent("Server truth")
    expect(sheet).not.toHaveTextContent("Idempotency")
  })
})

describe("DocumentPage reverse action", () => {
  it("is not offered for a payment generated from a deposit", async () => {
    const user = userEvent.setup()
    renderDocument({
      ...purchase,
      doc_type: "customer_receipt",
      doc_number: "CDA-1",
      party_id: "party-1",
      source: "deposit_apply",
    })
    await screen.findByRole("heading", { name: "CDA-1" })
    await user.click(
      await screen.findByRole("button", { name: "More document actions" })
    )
    await screen.findByRole("menuitem", { name: "View customer or supplier" })
    expect(screen.queryByRole("menuitem", { name: "Undo" })).toBeNull()
  })

  it("follows the per-person reverse permission", async () => {
    const user = userEvent.setup()
    authMock.user = {
      id: "acct-1",
      username: "acct",
      role: "accountant",
      capabilities: roleCapabilities("accountant"),
    }
    renderDocument()
    await screen.findByRole("heading", { name: "PO-1" })
    await user.click(
      await screen.findByRole("button", { name: "More document actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Undo" })
    ).toBeInTheDocument()
  })

  it("is not offered without the reverse permission", async () => {
    const user = userEvent.setup()
    authMock.user = {
      id: "acct-1",
      username: "acct",
      role: "accountant",
      capabilities: roleCapabilities("accountant", { document_reverse: false }),
    }
    renderDocument()
    await screen.findByRole("heading", { name: "PO-1" })
    await user.click(
      await screen.findByRole("button", { name: "More document actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "No additional actions" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Undo" })).toBeNull()
  })
})

describe("DocumentDeliveryPanel plain words", () => {
  it("describes a missing saved copy without technical wording", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([]))
    )
    render(
      <QueryClientProvider client={queryClient}>
        <DocumentDeliveryPanel
          document={purchase}
          canExport
          canSend
          onReload={async () => purchase}
        />
      </QueryClientProvider>
    )
    expect(
      await screen.findByText(/The saved copy is unavailable/)
    ).toBeVisible()
    expect(screen.queryByText(/server snapshot/)).not.toBeInTheDocument()
  })
})
