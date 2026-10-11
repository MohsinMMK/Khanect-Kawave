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

import type { RenderDocument } from "@/lib/render-document"
import type { AuthUser, DocumentView } from "@/lib/types"
import { postedOnAccount } from "./invoice-terms"
import { PostedInvoiceActions } from "./posted-invoice-actions"

const authMock = vi.hoisted(() => ({
  user: null as AuthUser | null,
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: authMock.user, isLoading: false, isError: false }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

function posted(overrides: Partial<DocumentView> = {}): DocumentView {
  return {
    id: "sale-1",
    doc_type: "sale",
    status: "posted",
    doc_number: "SI-1",
    period_id: "p1",
    party_id: "customer-1",
    originating_document_id: null,
    linked_document_id: null,
    currency: "QAR",
    memo: "",
    offset_amount: null,
    posted_at: "2026-10-08T09:00:00Z",
    journal_id: "j1",
    tax_status: "not_configured",
    tax_applied: false,
    lines: [],
    journal_lines: [],
    settlements: [],
    original_on_account: "24.00",
    render_document: {
      contract_version: 1,
      document_id: "sale-1",
      document_type: "sale",
      document_number: "SI-1",
      snapshot_version: 1,
      identity_provenance: "recorded_at_issue",
      issuer: { name: "Shop", address: null, phone: null, email: null },
      party_id: "customer-1",
      customer: {
        name: "Maya Stores",
        address: null,
        phone: null,
        email: "maya@example.test",
      },
      currency: "QAR",
      issued_at: "2026-10-08T09:00:00Z",
      tax_status: "not_configured",
      tax_applied: false,
      lines: [],
      amounts: {
        subtotal: "24.00",
        discount: "0.00",
        tax: "0.00",
        total: "24.00",
      },
      original_on_account: "24.00",
      terms: { payment_terms_days: null, due_on: null, provenance: "x" },
      references: { originating_document_id: null, linked_document_id: null },
    } satisfies RenderDocument,
    render_document_sha256: "a".repeat(64),
    ...overrides,
  }
}

function show(
  document: DocumentView,
  user: AuthUser,
  settings: () => Promise<Record<string, unknown>> = async () => ({
    shop_name: "Kawave",
  })
) {
  authMock.user = user
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(await settings()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    )
  )
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const page = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => (
      <PostedInvoiceActions document={document}>
        <button type="button">Done</button>
      </PostedInvoiceActions>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  return render(<RouterProvider router={router} />)
}

const sender: AuthUser = {
  id: "u1",
  username: "owner",
  role: "owner",
  capabilities: ["delivery_request"],
}

describe("PostedInvoiceActions", () => {
  it("offers view, email and record payment for an on-account customer invoice", async () => {
    const user = userEvent.setup()
    show(posted(), sender)
    expect(
      await screen.findByRole("link", { name: "View invoice SI-1" })
    ).toHaveAttribute("href", "/documents/sale-1")
    expect(screen.getByRole("link", { name: "Take payment" })).toHaveAttribute(
      "href",
      "/money?task=customer-payment&party=customer-1"
    )
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument()
    await user.click(
      await screen.findByRole("button", { name: "Email invoice" })
    )
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    expect(screen.getByDisplayValue("maya@example.test")).toBeInTheDocument()
  })

  it("explains a missing saved copy in the Print / PDF dialog", async () => {
    const user = userEvent.setup()
    show(
      posted({
        render_document: undefined as unknown as RenderDocument,
        render_document_sha256: undefined as unknown as string,
      }),
      { ...sender, capabilities: ["delivery_request", "document_export"] }
    )
    await user.click(await screen.findByRole("button", { name: "Print / PDF" }))
    const print = await screen.findByRole("dialog", { name: "Print / PDF" })
    expect(
      within(print).getByText(/The saved copy is unavailable/)
    ).toBeVisible()
    expect(within(print).queryByText(/server snapshot/)).not.toBeInTheDocument()
  })

  it("starts Print / PDF and Email with the business document defaults, even when settings arrive late", async () => {
    const user = userEvent.setup()
    let release: () => void = () => undefined
    const arrived = new Promise<void>((resolve) => {
      release = resolve
    })
    show(posted(), sender, async () => {
      await arrived
      return {
        shop_name: "Kawave",
        document_template_default: "simple",
        document_paper_default: "a5",
      }
    })
    expect(
      await screen.findByRole("link", { name: "View invoice SI-1" })
    ).toBeInTheDocument()
    release()
    await user.click(await screen.findByRole("button", { name: "Print / PDF" }))
    const print = await screen.findByRole("dialog", { name: "Print / PDF" })
    expect(within(print).getByLabelText("Document style")).toHaveValue("simple")
    expect(within(print).getByLabelText("Paper size")).toHaveValue("a5")
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    await user.click(
      await screen.findByRole("button", { name: "Email invoice" })
    )
    const email = await screen.findByRole("dialog")
    expect(within(email).getByLabelText("PDF style")).toHaveValue("simple")
    expect(within(email).getByLabelText("PDF paper")).toHaveValue("a5")
  })

  it("hides email without the delivery capability and payment for paid or walk-in sales", async () => {
    show(posted({ original_on_account: "0.00" }), {
      ...sender,
      role: "cashier",
      capabilities: [],
    })
    expect(
      await screen.findByRole("link", { name: "View invoice SI-1" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Email invoice" })).toBeNull()
    expect(screen.queryByRole("link", { name: "Take payment" })).toBeNull()
    expect(
      postedOnAccount({ party_id: null, original_on_account: "5.00" })
    ).toBe(false)
    expect(
      postedOnAccount({ party_id: "c", original_on_account: "5.00" })
    ).toBe(true)
  })
})
