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
import { formatShop } from "@/lib/shop-time"
import { keys } from "@/lib/query-keys"
import type { CashSessionView } from "@/lib/types"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { MoneyWorkspace } from "./money-workspace"
import {
  installViewport,
  json,
  restoreViewport,
} from "./money-workspace-test-support"
import {
  chooseService,
  layOutSale,
  restoreSaleLayout,
} from "@/features/sell/sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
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
      if (path === "/api/settings") return json(shopSettingsFixture())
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
function renderCashier(showSell = false) {
  const openSale = vi.fn()
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <NewSaleContext.Provider
            value={{ openSale, sellTo: vi.fn(), warmSale: vi.fn() }}
          >
            {showSell ? (
              <SellWorkspace
                open
                onCompleted={vi.fn()}
                onStartAnother={vi.fn()}
              />
            ) : (
              <MoneyWorkspace initialTab="cash-shift" />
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
  restoreSaleLayout()
  vi.unstubAllGlobals()
  restoreViewport()
})
describe("cashier cash attribution to the shop till", () => {
  it("shows a read-only owner till and New sale on a phone", async () => {
    installViewport(390)
    const { reads } = stubCashier([ownerTill])
    const { openSale } = renderCashier()
    const user = userEvent.setup()
    expect(
      await screen.findByText(
        `Open since ${formatShop(ownerTill.opened_at)}. The owner or an accountant manages it.`
      )
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Open till" })
    ).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Starting cash")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Counted cash")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Which till")).not.toBeInTheDocument()
    expect(screen.queryByText("Daily cash check")).not.toBeInTheDocument()
    expect(reads.some((path) => path.endsWith("/reconciliation"))).toBe(false)
    await user.click(screen.getByRole("button", { name: "New sale" }))
    expect(openSale).toHaveBeenCalledOnce()
  })
  it("keeps only the cashier's closed history below the shared till status", async () => {
    installViewport(1440)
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
    // The header, the one closed session and the Calculate footer.
    expect(rows).toHaveLength(3)
    expect(rows[1]).toHaveTextContent("Closed")
    expect(within(rows[1]).getAllByText("QAR 75.00")[0]).toBeVisible()
    expect(within(table).queryByText("QAR 200.00")).not.toBeInTheDocument()
    expect(within(table).queryByText("QAR 300.00")).not.toBeInTheDocument()
    expect(
      status.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })
  it("keeps a failed refresh recoverable and lets a cashier open a till only after a verified empty list", async () => {
    installViewport(1440)
    stubCashier([ownerTill])
    const { queryClient } = renderCashier()
    await screen.findByText(/The owner or an accountant manages it/)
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
      screen.queryByText(/The owner or an accountant manages it/)
    ).not.toBeInTheDocument()
    stubCashier([])
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByLabelText("Starting cash")).toBeVisible()
    expect(screen.getByRole("button", { name: "Open till" })).toBeEnabled()
  })

  it("preselects the owner's till in cashier Sell and carries its ID in the posted cash command", async () => {
    installViewport(1440)
    // jsdom lays nothing out: measure the sale at the window's width, as
    // the Sell suites do, so the cart sits beside the items.
    layOutSale()
    Element.prototype.scrollIntoView = vi.fn()
    const { posts } = stubCashier([ownerTill])
    renderCashier(true)
    const user = userEvent.setup()
    await chooseService(user, "Setup")
    const fee = screen.getByLabelText("Fee (QAR)")
    await waitFor(() => expect(fee).toHaveValue("150.00"))
    await user.click(fee)
    await user.keyboard("{Enter}")
    await user.click(
      screen.getByRole("button", { name: "Continue to payment" })
    )
    expect(screen.getByRole("combobox", { name: "Till" })).toHaveTextContent(
      `Till opened ${formatShop(ownerTill.opened_at)}`
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(posts[0]?.settlements).toEqual([
      { method: "cash", amount: "150.00", cash_session_id: ownerTill.id },
    ])
  })
})
