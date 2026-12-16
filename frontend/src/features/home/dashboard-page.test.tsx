import { useState, type ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { DashboardPage } from "./dashboard-page"
import { resetDashboardsForTests } from "./use-dashboards"

const authState = vi.hoisted(() => ({ role: "owner" }))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: {
      id: "u1",
      username: "staff",
      role: authState.role,
      current_business: { business_id: "b1" },
    },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    "aria-label": ariaLabel,
    className,
  }: {
    children: ReactNode
    to: string
    "aria-label"?: string
    className?: string
  }) => (
    <a href={to} aria-label={ariaLabel} className={className}>
      {children}
    </a>
  ),
  linkOptions: <T,>(options: T) => options,
}))

afterEach(async () => {
  // Leaving the page saves what is waiting; let that settle (refused) before
  // forgetting it, so the next case starts from the standard dashboards.
  cleanup()
  await new Promise((resolve) => setTimeout(resolve, 20))
  authState.role = "owner"
  resetDashboardsForTests()
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function notFound() {
  return json({ error: { code: "not_found", message: "Not found" } }, 404)
}

type Handler = (url: string, init?: RequestInit) => Response | undefined

/**
 * The shop as it is before the new dashboard figures are served: today's
 * sales, receivables and stock answer; sales-kpis, the monthly series,
 * payment mix and activity answer 404; saving a `dashboard` view is refused.
 */
function stubShop(extra?: Handler) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  const calls: { url: string; init?: RequestInit }[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      const answer = extra?.(url, init)
      if (answer) return answer
      if (url.includes("/api/home-summary"))
        return json({
          sales_total: "2840.00",
          transactions: 18,
          available_devices: 126,
          catalog_empty: false,
          parties_empty: false,
        })
      if (url.includes("/api/database-views") && init?.method === "PUT")
        return json(
          { error: { code: "validation", message: "Unknown layout" } },
          400
        )
      if (url.includes("/api/database-views"))
        return json({ personal: {}, shared: {}, can_share: false })
      if (url.includes("/api/documents/sales-summary"))
        return json({
          open: { count: 3, amount: "1200.00" },
          overdue: { count: 2, amount: "800.00" },
          paid: { count: 9, amount: "5000.00" },
        })
      if (url.includes("/api/due-queue"))
        return json([
          {
            document_id: "doc-1",
            doc_number: "INV-0042",
            doc_type: "sale",
            party_name: "Sample Trading",
            due_on: "2026-11-20",
            due_status: "overdue",
            open_amount: "800.00",
          },
        ])
      if (url.includes("/api/reports/operational/sales_by_hour"))
        return json({ rows: [] })
      return notFound()
    })
  )
  return calls
}

function renderDashboard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  function Harness() {
    const [id, setId] = useState<string | undefined>()
    return <DashboardPage dashboardId={id} onDashboardChange={setId} />
  }
  render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  )
}

const card = (name: string) => screen.getByRole("region", { name })

describe("DashboardPage", () => {
  it("opens on Overview with today's figures, and shows — where a figure is not served yet", async () => {
    stubShop()
    renderDashboard()

    expect(
      screen.getByRole("tab", { name: "Overview", selected: true })
    ).toBeVisible()
    for (const name of ["Sales", "Stock", "Money"])
      expect(screen.getByRole("tab", { name })).toBeVisible()

    const sales = await screen.findByRole("region", { name: "Sales today" })
    expect(await within(sales).findByText(/2,840\.00/)).toBeVisible()

    // sales-kpis answers 404: Owed falls back to the invoices summary.
    expect(
      await within(card("Owed to you")).findByText(/2,000\.00/)
    ).toBeVisible()
    // Nothing else serves the month's collections: it stays "—".
    await waitFor(() =>
      expect(within(card("Collected this month")).getByText("—")).toBeVisible()
    )
    expect(
      await within(card("Sales and money collected")).findByText(
        "Not available yet."
      )
    ).toBeVisible()
    // The overdue invoice is listed by its customer.
    expect(
      await within(card("Overdue invoices")).findByText("Sample Trading")
    ).toBeVisible()
  })

  it("offers no changes when the saved dashboards cannot be read, so they are never saved over", async () => {
    const calls = stubShop((url, init) =>
      url.includes("/api/database-views") && init?.method !== "PUT"
        ? json({ error: { code: "internal", message: "Down" } }, 500)
        : undefined
    )
    renderDashboard()
    expect(
      await screen.findByText(
        "Your dashboards could not be loaded. The standard ones are shown, and changes are off until you reload the page."
      )
    ).toBeVisible()
    expect(
      screen.getByRole("tab", { name: "Overview", selected: true })
    ).toBeVisible()
    for (const name of ["Edit cards", "Add card", "Add dashboard"])
      expect(screen.queryByRole("button", { name })).toBeNull()
    expect(
      calls.some(
        (call) =>
          call.url.includes("/api/database-views") &&
          call.init?.method === "PUT"
      )
    ).toBe(false)
  })

  it("keeps books-only cards from staff", async () => {
    authState.role = "cashier"
    stubShop()
    renderDashboard()
    expect(
      await screen.findByRole("region", { name: "Sales today" })
    ).toBeVisible()
    expect(screen.queryByRole("region", { name: "Stock value" })).toBeNull()
    expect(screen.queryByRole("region", { name: "Recent activity" })).toBeNull()
  })

  it("leaves the phone header room for its title, keeping the buttons' full names", async () => {
    stubShop()
    renderDashboard()
    const edit = await screen.findByRole("button", { name: "Edit cards" })
    expect(within(edit).getByText("Edit cards")).toHaveClass("max-sm:sr-only")
    const add = screen.getByRole("button", { name: "Add card" })
    expect(within(add).getByText("Add")).toHaveClass("md:hidden")
  })

  it("moves and resizes a card from the keyboard in edit mode, and says so", async () => {
    stubShop()
    renderDashboard()
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Edit cards" }))

    expect(
      screen.getByRole("toolbar", { name: "Sales today card" })
    ).toBeVisible()
    const handle = screen.getByRole("button", { name: "Move Sales today" })
    act(() => handle.focus())
    fireEvent.keyDown(handle, { key: "ArrowRight" })
    expect(
      await screen.findByText("Sales today moved to place 2 of 12.")
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Move Sales today" })
      ).toHaveFocus()
    )

    fireEvent.keyDown(
      screen.getByRole("button", { name: "Move Sales today" }),
      { key: "ArrowRight", shiftKey: true }
    )
    expect(
      await screen.findByText("Sales today is now Custom, 4 by 2.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Size of Sales today: Custom, 4 by 2",
      })
    ).toBeVisible()

    await user.click(screen.getByRole("button", { name: "Done" }))
    expect(
      screen.queryByRole("toolbar", { name: "Sales today card" })
    ).toBeNull()
  })

  it("adds a dashboard, then a card from the Add card sheet, and keeps the change when saving is refused", async () => {
    const calls = stubShop()
    renderDashboard()
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole("button", { name: "Add dashboard" })
    )

    expect(
      await screen.findByRole("tab", {
        name: "Untitled dashboard",
        selected: true,
      })
    ).toBeVisible()
    expect(screen.getByText("This dashboard is empty")).toBeVisible()

    await user.click(screen.getByRole("button", { name: "Add card" }))
    const sheet = within(
      await screen.findByRole("dialog", { name: "Add card" })
    )
    expect(sheet.getByText("Adding to Untitled dashboard")).toBeVisible()
    await user.type(
      sheet.getByRole("searchbox", { name: "Search cards" }),
      "overdue"
    )
    expect(sheet.queryByText("Top items")).toBeNull()
    await user.click(
      sheet.getByRole("button", { name: "Add Overdue invoices" })
    )
    expect(
      await sheet.findByRole("button", { name: "Add Overdue invoices again" })
    ).toBeVisible()
    expect(sheet.getByText("On page")).toBeVisible()

    expect(
      await screen.findByRole("region", { name: "Overdue invoices" })
    ).toBeInTheDocument()

    // The server does not take layout `dashboard` yet: the page keeps it.
    await waitFor(
      () =>
        expect(
          screen.getByText(
            "Your changes stay while this page is open. They could not be saved yet."
          )
        ).toBeVisible(),
      { timeout: 3000 }
    )
    const put = calls.find(
      (call) =>
        call.url.includes("/api/database-views") && call.init?.method === "PUT"
    )
    expect(JSON.parse(put?.init?.body as string)).toMatchObject({
      register: "kawave.dashboards.v1",
      scope: "personal",
    })
    await user.keyboard("{Escape}")
    expect(
      await screen.findByRole("tab", { name: "Untitled dashboard" })
    ).toBeVisible()
    expect(
      screen.getByRole("region", { name: "Overdue invoices" })
    ).toBeVisible()
  })
})
