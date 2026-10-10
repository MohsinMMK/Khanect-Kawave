import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { SidebarProvider } from "@/components/ui/sidebar"
import { SellWorkspace } from "@/features/sell/sell-workspace"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import { formatQatar } from "@/lib/qatar"
import { keys } from "@/lib/query-keys"
import type { CashSessionView } from "@/lib/types"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { MoneyWorkspace } from "./money-workspace"
import {
  installViewport,
  json,
  restoreViewport,
} from "./money-workspace-test-support"

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "cashier", username: "cashier", role: "cashier" },
  }),
}))
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return {
    ...actual,
    previewPromotions: vi.fn(async (body: { lines: { gross: string }[] }) => ({
      discount: "0.00",
      net: body.lines
        .reduce((total, line) => total + Number(line.gross), 0)
        .toFixed(2),
      token: "reviewed-promotion-token",
    })),
  }
})
const ownerTill: CashSessionView = {
  id: "owner-till",
  status: "open",
  opened_by_user_id: "owner",
  opened_at: "2026-10-10T06:35:00Z",
  closed_at: null,
  opening_cash: "200.00",
  counted_cash: null,
  expected_cash: null,
  variance_amount: null,
  notes: "",
}
const cashierClosedTill: CashSessionView = {
  ...ownerTill,
  id: "cashier-closed-till",
  status: "closed",
  opened_by_user_id: "cashier",
  closed_at: "2026-10-10T07:00:00Z",
  opening_cash: "75.00",
  counted_cash: "75.00",
  expected_cash: "75.00",
  variance_amount: "0.00",
}
function stubCashier(sessions: CashSessionView[]) {
  const posts: {
    settlements: { cash_session_id: string; method: string; amount: string }[]
  }[] = []
  const reads: string[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input, "http://localhost").pathname
      if (init?.method === "POST" && path === "/api/sales") {
        if (typeof init.body !== "string")
          throw new Error("Expected sale JSON body")
        posts.push(JSON.parse(init.body) as (typeof posts)[number])
        return json({ id: "sale", doc_number: "SI-1", party_id: null }, 201)
      }
      reads.push(path)
      if (path === "/api/cash-sessions") return json(sessions)
      if (path === "/api/transaction-date")
        return json(foundationDateReadiness("2026-10-10"))
      if (path === "/api/settings")
        return json({ tax_status: "not_configured" })
      if (path === "/api/periods/open")
        return json([
          {
            id: "period",
            name: "October",
            starts_on: "2026-10-01",
            ends_on: "2026-10-31",
          },
        ])
      if (path === "/api/services")
        return json([{ id: "setup", name: "Setup", is_active: true }])
      if (path === "/api/pricing/resolve")
        return json({
          price: "150.00",
          source_type: "base",
          source_label: "Base selling price",
          price_group_id: null,
        })
      if (path.endsWith("/reconciliation"))
        throw new Error(
          "Cashier must not request another user's reconciliation"
        )
      return json([])
    })
  )
  return { posts, reads }
}
function renderCashier(
  showSell = false,
  initialTab: "cash-shift" | "cash-movement" = "cash-shift"
) {
  const openSale = vi.fn()
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <NewSaleContext.Provider value={{ openSale, warmSale: vi.fn() }}>
            {showSell ? (
              <SellWorkspace
                open
                onOpenChange={vi.fn()}
                onCompleted={vi.fn()}
                onStartAnother={vi.fn()}
              />
            ) : (
              <MoneyWorkspace initialTab={initialTab} />
            )}
          </NewSaleContext.Provider>
        </SidebarProvider>
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
  return { openSale, queryClient }
}
afterEach(() => {
  vi.unstubAllGlobals()
  restoreViewport()
})
describe("cashier cash attribution to the shop till", () => {
  it.each([1440, 390])(
    "shows a read-only owner till and Start a sale at %i px",
    async (width) => {
      installViewport(width)
      const { reads } = stubCashier([ownerTill])
      const { openSale } = renderCashier()
      const user = userEvent.setup()
      expect(
        await screen.findByText(
          `Till open since ${formatQatar(ownerTill.opened_at)} (Qatar). Your cash sales go to this till. The owner or an accountant closes it.`
        )
      ).toBeVisible()
      expect(
        screen.queryByRole("button", { name: "Open till" })
      ).not.toBeInTheDocument()
      expect(screen.queryByLabelText("Opening float")).not.toBeInTheDocument()
      expect(screen.queryByLabelText("Counted cash")).not.toBeInTheDocument()
      expect(
        screen.queryByLabelText("Till for reconciliation and cash actions")
      ).not.toBeInTheDocument()
      expect(screen.queryByText("Daily reconciliation")).not.toBeInTheDocument()
      expect(reads.some((path) => path.endsWith("/reconciliation"))).toBe(false)
      await user.click(screen.getByRole("button", { name: "Start a sale" }))
      expect(openSale).toHaveBeenCalledOnce()
    }
  )
  it.each([1440, 390])(
    "keeps only the cashier's closed history below the shared till status at %i px",
    async (width) => {
      installViewport(width)
      stubCashier([
        ownerTill,
        cashierClosedTill,
        {
          ...cashierClosedTill,
          id: "owner-closed-till",
          opened_by_user_id: "owner",
          opening_cash: "300.00",
        },
      ])
      renderCashier()
      const status = await screen.findByRole("status")
      const table = await screen.findByRole("table")
      const rows = within(table).getAllByRole("row")
      expect(rows).toHaveLength(2)
      expect(rows[1]).toHaveTextContent("Closed")
      expect(within(rows[1]).getAllByText("QAR 75.00")[0]).toBeVisible()
      expect(within(table).queryByText("QAR 200.00")).not.toBeInTheDocument()
      expect(within(table).queryByText("QAR 300.00")).not.toBeInTheDocument()
      expect(
        status.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    }
  )
  it.each([1440, 390])(
    "explains who handles cash movement on the shared till at %i px",
    async (width) => {
      installViewport(width)
      const { reads } = stubCashier([ownerTill, cashierClosedTill])
      renderCashier(false, "cash-movement")
      expect(
        await screen.findByText(
          "Cash in and out on this till is handled by the owner or an accountant."
        )
      ).toBeVisible()
      expect(screen.queryByLabelText("Cash in or out")).not.toBeInTheDocument()
      expect(screen.queryByLabelText("Amount")).not.toBeInTheDocument()
      expect(screen.queryByRole("table")).not.toBeInTheDocument()
      expect(reads.some((path) => path.endsWith("/reconciliation"))).toBe(false)
    }
  )
  it.each([1440, 390])(
    "lets a cashier open a till when none is open at %i px",
    async (width) => {
      installViewport(width)
      stubCashier([])
      renderCashier()
      expect(await screen.findByLabelText("Opening float")).toBeVisible()
      expect(screen.getByRole("button", { name: "Open till" })).toBeEnabled()
    }
  )
  it("keeps a failed refresh recoverable and restores opening only after a verified empty list", async () => {
    installViewport(1440)
    stubCashier([ownerTill])
    const { queryClient } = renderCashier()
    await screen.findByText(/Your cash sales go to this till/)
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(
          {
            error: { code: "internal", message: "Till list failed" },
          },
          500
        )
      )
    )
    await queryClient.invalidateQueries({ queryKey: keys.cash })
    expect(await screen.findByText(/Service unavailable/)).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Open till" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Your cash sales go to this till/)
    ).not.toBeInTheDocument()
    stubCashier([])
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByLabelText("Opening float")).toBeVisible()
  })

  it("preselects the owner's till in cashier Sell and carries its ID in the posted cash command", async () => {
    installViewport(1440)
    Element.prototype.scrollIntoView = vi.fn()
    const { posts } = stubCashier([ownerTill])
    renderCashier(true)
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    const fee = screen.getByLabelText("Fee (QAR)")
    await waitFor(() => expect(fee).toHaveValue("150.00"))
    await user.click(fee)
    await user.keyboard("{Enter}")
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
    expect(screen.getByRole("combobox", { name: "Till" })).toHaveTextContent(
      `Till opened ${formatQatar(ownerTill.opened_at)} · QAR 200.00`
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
    await user.click(screen.getByRole("button", { name: "Post sale" }))
    await screen.findByRole("heading", { name: "Sale posted" })
    expect(posts[0]?.settlements).toEqual([
      { method: "cash", amount: "150.00", cash_session_id: ownerTill.id },
    ])
  })
})
