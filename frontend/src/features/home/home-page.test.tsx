import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { shopSettingsFixture } from "@/test/shop-settings-fixtures"
import { HomePage } from "./home-page"

const saleAction = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock("@/features/sell/use-new-sale", () => ({
  useNewSale: () => ({ openSale: saleAction.open, warmSale: vi.fn() }),
}))

const authState = vi.hoisted(() => ({ role: "owner" }))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: { id: "u1", username: "staff", role: authState.role },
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

/** The mocked link's href: the route plus its defined search values. */
function linkHref(
  to: string,
  search?: Record<string, string | number | boolean | undefined>
): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(search ?? {})) {
    if (value !== undefined) query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `${to}?${text}` : to
}

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    search,
    "aria-label": ariaLabel,
    className,
  }: {
    children: ReactNode
    to: string
    search?: Record<string, string | number | boolean | undefined>
    "aria-label"?: string
    className?: string
  }) => (
    <a href={linkHref(to, search)} aria-label={ariaLabel} className={className}>
      {children}
    </a>
  ),
  linkOptions: <T,>(options: T) => options,
}))

afterEach(() => {
  saleAction.open.mockClear()
  authState.role = "owner"
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const zeroSummary = {
  sales_total: "0.00",
  transactions: 0,
  available_devices: 0,
  catalog_empty: false,
  parties_empty: false,
}

function renderHome() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <HomePage />
    </QueryClientProvider>
  )
  return within(screen.getByRole("region", { name: "Next action" }))
}

/** Opens Shop details from the header's More menu. */
async function openShopDetails(header: ReturnType<typeof within>) {
  const user = userEvent.setup()
  await user.click(header.getByRole("button", { name: "More" }))
  await user.click(
    await screen.findByRole("menuitem", { name: "Shop details" })
  )
  return within(await screen.findByRole("dialog", { name: "Shop details" }))
}

const BOOKS_WARNING = /can't be saved until the books are open/

/** Clears one rendered case so the next case in the same test starts fresh. */
function resetCase() {
  cleanup()
  saleAction.open.mockClear()
  authState.role = "owner"
  vi.unstubAllGlobals()
}

describe("HomePage", () => {
  it("shows live overview totals and alerts, and keeps failed figures unavailable with a retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/home-summary")) {
          return json({
            sales_total: "2840.00",
            transactions: 18,
            available_devices: 126,
            catalog_empty: false,
            parties_empty: false,
          })
        }
        if (url.includes("/api/operational-alerts")) {
          return json([
            {
              id: "closed-till",
              severity: "warning",
              title: "Till closed",
              description: "Open till",
              count: 1,
              action_label: "Open till",
              action_href: "/money?task=cash-shift",
            },
            {
              id: "low-stock",
              severity: "warning",
              title: "Low stock",
              description: "Reorder stock",
              count: 2,
              action_label: "View stock",
              action_href: "/devices",
            },
          ])
        }
        if (url.includes("/api/settings")) return json(shopSettingsFixture())
        return json([])
      })
    )
    renderHome()
    const overview = within(
      screen.getByRole("region", { name: "Today's overview" })
    )
    expect(await overview.findByText("QAR 2,840.00")).toBeInTheDocument()
    expect(overview.getByText("18")).toBeInTheDocument()
    expect(overview.getByText("126")).toBeInTheDocument()
    expect(await overview.findByText("3")).toBeInTheDocument()
    fireEvent.click(overview.getByRole("button", { name: /Things to do/ }))
    const alerts = within(screen.getByRole("dialog", { name: "Things to do" }))
    expect(alerts.getByText("Low stock")).toBeInTheDocument()
    expect(alerts.getByRole("link", { name: "View stock" })).toHaveAttribute(
      "href",
      "/devices"
    )
    // A server href's query string reaches the router as search values.
    expect(alerts.getByRole("link", { name: "Open till" })).toHaveAttribute(
      "href",
      "/money?task=cash-shift"
    )
    expect(
      screen.queryByRole("region", { name: "Shop setup" })
    ).not.toBeInTheDocument()

    resetCase()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (
          url.includes("/api/home-summary") ||
          url.includes("/api/operational-alerts")
        ) {
          return json(
            { error: { code: "unavailable", message: "Offline" } },
            503
          )
        }
        if (url.includes("/api/settings")) return json(shopSettingsFixture())
        return json([])
      })
    )
    renderHome()
    const failedOverview = within(
      screen.getByRole("region", { name: "Today's overview" })
    )
    expect((await failedOverview.findAllByText("Unavailable")).length).toBe(4)
    expect(
      failedOverview.getByRole("button", { name: "Retry figures" })
    ).toBeEnabled()
    expect(failedOverview.queryByText("0")).not.toBeInTheDocument()
    fireEvent.click(
      failedOverview.getByRole("button", { name: /Things to do/ })
    )
    expect(
      within(screen.getByRole("dialog", { name: "Things to do" })).getByRole(
        "button",
        { name: "Reload alerts" }
      )
    ).toBeEnabled()
  })

  it("gives owners and accountants the books action and first-use setup, and keeps them from a cashier", async () => {
    for (const role of ["owner", "accountant"] as const) {
      authState.role = role
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          const url = String(input)
          if (url.includes("/api/settings")) {
            return json(shopSettingsFixture())
          }
          if (url.includes("/api/periods")) return json([])
          if (url.includes("/api/cash-sessions")) return json([])
          if (url.includes("/api/home-summary"))
            return json({
              ...zeroSummary,
              catalog_empty: true,
              parties_empty: true,
            })
          if (url.includes("/api/operational-alerts")) return json([])
          return json({ error: { code: "not_found", message: url } }, 404)
        })
      )
      const nextAction = renderHome()
      expect(
        await nextAction.findByRole("link", {
          name: /^Open the books for \d{4}$/,
        })
      ).toHaveAttribute("href", "/accounting?task=new-period")
      // The header holds only More and the next action: no date, no status.
      expect(nextAction.getAllByRole("button")).toHaveLength(1)
      expect(nextAction.getAllByRole("link")).toHaveLength(1)
      expect(nextAction.queryByRole("time")).toBeNull()
      expect(screen.getByText(BOOKS_WARNING)).toBeInTheDocument()
      expect(screen.queryByText(/Ask an owner/)).not.toBeInTheDocument()
      const details = await openShopDetails(nextAction)
      expect(details.getByText("Not open for today")).toBeInTheDocument()
      expect(details.getByText("Till is closed")).toBeInTheDocument()
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "Shop details" })).getByRole(
          "button",
          { name: "Close" }
        )
      )
      // Home's shortcuts open the same create forms as the + menus.
      for (const [name, href] of [
        [/^New invoice/, "/invoices/new"],
        [/^New quote/, "/quotes/new"],
        [/^Add customer/, "/customers?create=true"],
        [/^New purchase/, "/purchases?create=true"],
        [/^Add item/, "/catalog?create=true"],
        [/^Add supplier/, "/suppliers?create=true"],
      ] as const) {
        expect(screen.getByRole("link", { name })).toHaveAttribute("href", href)
      }
      expect(
        screen.getByRole("button", { name: /^New sale/ })
      ).toBeInTheDocument()
      expect(
        screen.queryByText("Accessory moving average remains provisional.")
      ).not.toBeInTheDocument()
      expect(screen.queryByText(/local CLI bootstrap/i)).not.toBeInTheDocument()
      expect(
        screen.queryByText(/UI never shows that password/i)
      ).not.toBeInTheDocument()
      resetCase()
    }

    authState.role = "cashier"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (String(input).includes("/api/settings"))
          return json(shopSettingsFixture())
        if (String(input).includes("/api/home-summary"))
          return json(zeroSummary)
        return json([])
      })
    )
    const cashierAction = renderHome()
    expect(
      await screen.findByText(
        /Ask an owner or accountant to open the books for today/
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /Open the books/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /New purchase/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /Add item/ })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: /Browse catalog/ })
    ).toHaveAttribute("href", "/catalog")
    expect(cashierAction.queryByRole("link")).not.toBeInTheDocument()
    expect(cashierAction.getAllByRole("button")).toHaveLength(1)
    expect(
      (await openShopDetails(cashierAction)).getByText("Till is closed")
    ).toBeInTheDocument()
  })

  it("keeps the books action unavailable while loading and offers a retry when status fails, never a false absence", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/periods/open"))
          return new Promise<Response>(() => undefined)
        if (url.includes("/api/settings")) return json(shopSettingsFixture())
        if (url.includes("/api/home-summary")) return json(zeroSummary)
        return json([])
      })
    )
    const loadingAction = renderHome()
    const checkingBooks = await loadingAction.findByRole("button", {
      name: "Checking the books",
    })
    expect(checkingBooks).toBeDisabled()
    expect(checkingBooks).toHaveAttribute("aria-busy", "true")
    expect(loadingAction.getAllByRole("button")).toHaveLength(2)
    expect(loadingAction.queryByRole("link")).not.toBeInTheDocument()
    // No false "not open" while the books are still loading.
    expect(screen.queryByText(BOOKS_WARNING)).not.toBeInTheDocument()
    const loadingDetails = await openShopDetails(loadingAction)
    expect(
      loadingDetails.queryByText("Not open for today")
    ).not.toBeInTheDocument()

    resetCase()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/periods/open")) {
          return json(
            { error: { code: "unavailable", message: "Offline" } },
            503
          )
        }
        if (url.includes("/api/settings")) return json(shopSettingsFixture())
        if (url.includes("/api/home-summary")) return json(zeroSummary)
        return json([])
      })
    )
    const failedAction = renderHome()
    expect(
      await failedAction.findByRole("button", { name: "Retry books" })
    ).toBeEnabled()
    expect(failedAction.getAllByRole("button")).toHaveLength(2)
    expect(screen.queryByText(/Open period: None/)).not.toBeInTheDocument()
    expect(screen.queryByText(BOOKS_WARNING)).not.toBeInTheDocument()
    expect(
      (await openShopDetails(failedAction)).getByText(
        "Books status unavailable"
      )
    ).toBeInTheDocument()
  })

  it("gates the primary action on every till state: pending, closed, open and error", async () => {
    const cases = [
      {
        state: "pending",
        tillStatus: "Checking till",
        action: "Checking till",
      },
      { state: "closed", tillStatus: "Till is closed", action: "Open till" },
      { state: "open", tillStatus: "Till is open", action: "New sale" },
      {
        state: "error",
        tillStatus: "Till status unavailable",
        action: "Retry till",
      },
    ] as const
    for (const { state, tillStatus, action } of cases) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          const url = String(input)
          if (url.includes("/api/periods/open"))
            return json([
              {
                id: "p1",
                name: "Every year",
                starts_on: "2000-01-01",
                ends_on: "2999-12-31",
              },
            ])
          if (url.includes("/api/settings")) return json(shopSettingsFixture())
          if (url.includes("/api/home-summary")) return json(zeroSummary)
          if (url.includes("/api/cash-sessions")) {
            if (state === "pending")
              return new Promise<Response>(() => undefined)
            if (state === "error")
              return json(
                { error: { code: "unavailable", message: "Offline" } },
                503
              )
            return json(
              state === "open"
                ? [
                    {
                      id: "t1",
                      status: "open",
                      opened_at: "2026-09-12T08:00:00Z",
                    },
                  ]
                : []
            )
          }
          return json([])
        })
      )
      const nextAction = renderHome()
      await nextAction.findByRole(state === "closed" ? "link" : "button", {
        name: action,
      })
      await waitFor(() =>
        expect(
          nextAction.queryByRole("button", { name: "Checking the books" })
        ).not.toBeInTheDocument()
      )
      if (state === "pending" || state === "error") {
        expect(
          nextAction.getByRole("button", { name: action })
        ).toBeInTheDocument()
        expect(nextAction.getAllByRole("button")).toHaveLength(2)
        expect(nextAction.queryByRole("link")).not.toBeInTheDocument()
      } else if (state === "open") {
        fireEvent.click(nextAction.getByRole("button", { name: action }))
        expect(saleAction.open).toHaveBeenCalledOnce()
      } else {
        expect(nextAction.getByRole("link", { name: action })).toHaveAttribute(
          "href",
          "/money?task=cash-shift"
        )
        expect(nextAction.getAllByRole("link")).toHaveLength(1)
        expect(nextAction.getAllByRole("button")).toHaveLength(1)
      }
      // Books open for today stay out of the way.
      expect(screen.queryByText(BOOKS_WARNING)).not.toBeInTheDocument()
      const details = await openShopDetails(nextAction)
      expect(details.getByText(tillStatus)).toBeInTheDocument()
      resetCase()
    }
  })

  it("asks to open the books when no open period covers today and to reopen a closed period that does", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/periods/open"))
          return json([
            {
              id: "p-old",
              name: "2020",
              starts_on: "2020-01-01",
              ends_on: "2020-12-31",
            },
          ])
        if (url.includes("/api/settings")) return json(shopSettingsFixture())
        if (url.includes("/api/home-summary")) return json(zeroSummary)
        return json([])
      })
    )
    const openAction = renderHome()
    expect(
      await openAction.findByRole("link", {
        name: /^Open the books for \d{4}$/,
      })
    ).toBeInTheDocument()
    expect(openAction.queryByRole("link", { name: "Open till" })).toBeNull()
    expect(screen.getByText(BOOKS_WARNING)).toBeInTheDocument()

    resetCase()
    const year = new Date().getUTCFullYear()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/periods/open")) return json([])
        if (url.includes("/api/periods"))
          return json([
            {
              id: "p-closed",
              name: "Closed year",
              starts_on: `${year - 1}-01-01`,
              ends_on: `${year + 1}-12-31`,
              status: "closed",
            },
          ])
        if (url.includes("/api/settings")) return json(shopSettingsFixture())
        if (url.includes("/api/home-summary")) return json(zeroSummary)
        return json([])
      })
    )
    const reopenAction = renderHome()
    expect(
      await reopenAction.findByRole("link", {
        name: "Reopen the books for Closed year",
      })
    ).toHaveAttribute("href", "/accounting?view=periods&period=p-closed")
    expect(
      reopenAction.queryByRole("link", { name: /^Open the books for/ })
    ).toBeNull()
  })

  it("shows today's table-service figures only to a shop that serves tables", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/settings")) return json(shopSettingsFixture())
        if (url.includes("/api/home-summary"))
          return json({
            ...zeroSummary,
            sales_total: "33.60",
            transactions: 2,
            table_service: {
              open_tables: 2,
              average_bill: "16.80",
              top_items: [
                { name: "Burger · Regular", quantity: "4.0000" },
                { name: "Latte", quantity: "1.0000" },
              ],
            },
          })
        return json([])
      })
    )
    renderHome()
    const tables = await screen.findByRole("region", {
      name: "Table service today",
    })
    const panel = (title: string) =>
      within(tables).getByRole("heading", { name: title }).closest("div")!
        .parentElement!.textContent
    expect(panel("Open tables")).toContain("2")
    expect(panel("Average bill")).toContain("16.80")
    const top = within(tables).getByRole("list", { name: "Top items today" })
    expect(
      within(top)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual(["Burger · Regular× 4", "Latte× 1"])

    resetCase()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/settings")) return json(shopSettingsFixture())
        if (url.includes("/api/home-summary"))
          return json({
            ...zeroSummary,
            table_service: {
              open_tables: 0,
              average_bill: null,
              top_items: [],
            },
          })
        return json([])
      })
    )
    renderHome()
    const quiet = await screen.findByRole("region", {
      name: "Table service today",
    })
    expect(
      within(quiet).getByText("Nothing sold yet today")
    ).toBeInTheDocument()

    resetCase()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input)
        if (url.includes("/api/settings")) return json(shopSettingsFixture())
        if (url.includes("/api/home-summary"))
          return json({ ...zeroSummary, table_service: null })
        return json([])
      })
    )
    renderHome()
    // The summary has arrived (its counts show) and has no tables.
    await screen.findAllByText("0")
    expect(
      screen.queryByRole("region", { name: "Table service today" })
    ).not.toBeInTheDocument()
  })
})
