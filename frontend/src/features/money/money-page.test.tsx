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
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { sessionRuntime } from "@/lib/session-runtime"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { MoneyPage } from "./money-page"
import { validateMoneySearch, type MoneySearch } from "./money-search"
import {
  installViewport,
  json,
  restoreViewport,
} from "./money-workspace-test-support"

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "books", role: "accountant" },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

const payment = {
  id: "pay-1",
  doc_type: "customer_receipt",
  direction: "in",
  doc_number: "RCT-0001",
  transaction_date: "2026-10-10",
  posted_at: "2026-10-10T09:00:00Z",
  party_id: "cus-1",
  party_name: "Maya Stores",
  amount: "150.00",
  methods: ["cash"],
  settlements: [{ method: "cash", amount: "150.00", terminal_reference: null }],
  memo: "",
  staff_name: "Books",
  status: "posted",
  applied_to: [
    {
      document_id: "inv-7",
      doc_type: "sales_invoice",
      doc_number: "INV-0007",
      amount: "150.00",
    },
  ],
}

const expense = {
  id: "exp-1",
  doc_number: "EXP-0001",
  transaction_date: "2026-10-11",
  posted_at: "2026-10-11T09:00:00Z",
  category_id: "cat-rent",
  category_name: "Rent",
  account_code: "6100",
  account_name: "Operating expense",
  amount: "900.00",
  methods: ["bank_transfer"],
  settlements: [
    { method: "bank_transfer", amount: "900.00", terminal_reference: null },
  ],
  memo: "October rent",
  staff_name: "Books",
  status: "posted",
}

function installFetch() {
  const urls: string[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      urls.push(input)
      if (input.includes("/api/payments?"))
        return json({ rows: [payment], has_more: false, total: 1 })
      if (input.includes("/api/expenses?"))
        return json({ rows: [expense], has_more: false, total: 1 })
      if (input.includes("/api/transaction-date"))
        return json(foundationDateReadiness("2026-10-15"))
      if (input.includes("/api/expense-categories"))
        return json([
          {
            id: "cat-rent",
            name: "Rent",
            account_id: "acc-opex",
            account_code: "6100",
            account_name: "Operating expense",
            is_active: true,
          },
        ])
      return json([])
    })
  )
  return urls
}

function renderMoneyPage(path: string) {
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
  const money = createRoute({
    getParentRoute: () => root,
    path: "/money",
    validateSearch: validateMoneySearch,
    component: function MoneyTestRoute() {
      const search = money.useSearch()
      const navigate = useNavigate({ from: "/money" })
      return (
        <MoneyPage
          search={search}
          onSearchChange={(patch: Partial<MoneySearch>) =>
            void navigate({
              search: (previous) => ({ ...previous, ...patch }),
              replace: true,
            })
          }
        />
      )
    },
  })
  const document = createRoute({
    getParentRoute: () => root,
    path: "/documents/$documentId",
    component: () => <p>Document detail</p>,
  })
  const customers = createRoute({
    getParentRoute: () => root,
    path: "/customers",
    component: () => <p>Customers</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([money, document, customers]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <SidebarProvider>
      <RouterProvider router={router} />
    </SidebarProvider>
  )
  return router
}

function currentSearch(router: ReturnType<typeof renderMoneyPage>) {
  return router.state.location.search as MoneySearch
}

afterEach(() => {
  vi.unstubAllGlobals()
  restoreViewport()
  window.localStorage.clear()
  sessionRuntime.adopt(null, true)
})

describe("MoneyPage", () => {
  it("opens on Payments with one primary task, every other task under More, and closes the payment sheet back to the register", async () => {
    installViewport(1440)
    installFetch()
    const user = userEvent.setup()
    const router = renderMoneyPage("/money")

    expect(
      await screen.findByRole("tablist", { name: "Cash & payments views" })
    ).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: /Payments/ })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(screen.queryByRole("tab", { name: /Actions/ })).toBeNull()
    expect(
      await screen.findAllByRole("button", { name: "Show payment RCT-0001" })
    ).not.toHaveLength(0)

    await user.click(screen.getByRole("button", { name: "More money actions" }))
    const menu = await screen.findByRole("menu")
    for (const task of [
      "Pay supplier",
      "Record expense",
      "Till",
      "Bank deposit or withdrawal",
      "Record card payout",
    ])
      expect(
        within(menu).getByRole("menuitem", { name: task })
      ).toBeInTheDocument()
    expect(
      within(menu).queryByRole("menuitem", { name: "Take customer payment" })
    ).toBeNull()
    await user.keyboard("{Escape}")

    await user.click(screen.getByRole("button", { name: "Take payment" }))
    await waitFor(() =>
      expect(currentSearch(router).task).toBe("customer-payment")
    )

    // The payment task is one sheet that closes back to the register.
    expect(
      await screen.findByRole("dialog", { name: "Take customer payment" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Save payment" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() => expect(currentSearch(router).task).toBeUndefined())
    expect(screen.getByRole("tab", { name: /Payments/ })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  })

  it("asks for money in on the Money in view and opens a payment in its record sheet", async () => {
    installViewport(1440)
    const urls = installFetch()
    const user = userEvent.setup()
    const router = renderMoneyPage("/money?view=received")

    const open = await screen.findAllByRole("button", {
      name: "Show payment RCT-0001",
    })
    const register = urls.find((url) => url.includes("/api/payments?"))
    expect(register).toContain("direction=in")
    expect(register).toContain("sort=date_desc")
    await user.click(open[0])

    await waitFor(() => expect(currentSearch(router).payment).toBe("pay-1"))
    const sheet = await screen.findByRole("dialog")
    expect(
      within(sheet).getByRole("heading", { name: "RCT-0001" })
    ).toBeInTheDocument()
    expect(within(sheet).getByText("Maya Stores")).toBeInTheDocument()
    expect(
      within(sheet).getByRole("link", { name: "Open INV-0007" })
    ).toHaveAttribute("href", "/documents/inv-7")
  })

  it("moves Go to till into the till task in the URL and opens the expense task from the expenses header", async () => {
    installViewport(1440)
    installFetch()
    const user = userEvent.setup()
    const router = renderMoneyPage("/money?task=cash-movement")

    await user.click(await screen.findByRole("button", { name: "Go to till" }))
    await waitFor(() => expect(currentSearch(router).task).toBe("cash-shift"))
    cleanup()

    // Expenses list and open the existing expense task from the header.
    installFetch()
    const expenses = renderMoneyPage("/money?view=expenses")

    await screen.findAllByRole("button", { name: "Show expense EXP-0001" })
    await user.click(screen.getByRole("button", { name: "Record expense" }))

    await waitFor(() => expect(currentSearch(expenses).task).toBe("expense"))
    expect(currentSearch(expenses).view).toBe("expenses")
  })
})
