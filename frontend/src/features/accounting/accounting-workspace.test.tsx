import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { pickCalendarDate } from "@/test/calendar"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useEffect, useState, type ComponentProps } from "react"
import {
  fireEvent,
  act,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { AccountingWorkspace } from "./accounting-workspace"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import { keys } from "@/lib/query-keys"
import type { AccountingSearch } from "./accounting-views"

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, ...props }: ComponentProps<"a"> & { to: string }) => (
    <a href={to} {...props} />
  ),
  // Shown on its own: an open form has no other page to leave for.
  useRouter: () => null,
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: { id: "u1", username: "books", role: "accountant" },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  // Saved database views live in this browser; each test starts clean.
  window.localStorage.clear()
  window.sessionStorage.clear()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const balance = {
  account_id: "a-sales",
  code: "4000",
  name: "Sales",
  nature: "revenue",
  report_group: "income",
  account_purpose: "sales",
  debit: "0.00",
  credit: "100.00",
  balance: "100.00",
}

/** The route's search params, kept in state as the router would. */
function AccountingHarness({ initial = {} }: { initial?: AccountingSearch }) {
  const [search, setSearch] = useState<AccountingSearch>(initial)
  const patch = (next: Partial<AccountingSearch>) =>
    setSearch((current) => ({ ...current, ...next }))
  return (
    <>
      <AccountingWorkspace
        search={search}
        onSearchChange={patch}
        onSearchPush={patch}
      />
      {/* The URL's search, for tests that check what a link would hold. */}
      <output data-testid="accounting-search" hidden>
        {JSON.stringify(search)}
      </output>
    </>
  )
}

/** The route search the harness holds, with blank keys left out. */
function currentSearch(): AccountingSearch {
  return JSON.parse(
    screen.getByTestId("accounting-search").textContent ?? "{}"
  ) as AccountingSearch
}

function renderAccounting(initial: AccountingSearch = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <SidebarProvider>
        <AccountingHarness initial={initial} />
      </SidebarProvider>
    </QueryClientProvider>
  )
  return { ...view, queryClient }
}

function viewTab(name: string) {
  return screen.getByRole("tab", { name, hidden: true })
}

function mockBooksApi(
  extra?: (
    url: string,
    init?: RequestInit
  ) => Response | Promise<Response> | null
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-01-15"))
      const url = input
      const override = extra?.(url, init)
      if (override) return override
      if (url.includes("/api/reports/trial-balance")) {
        return json({
          as_of: null,
          accounts: [],
          total_debit: "0.00",
          total_credit: "0.00",
        })
      }
      if (url.includes("/api/reports/profit-and-loss")) {
        return json({
          from_date: null,
          to_date: null,
          income: [balance],
          cogs: [],
          expenses: [],
          gross_profit: "100.00",
          net_result: "100.00",
        })
      }
      if (url.includes("/api/reports/balance-sheet")) {
        return json({
          as_of: null,
          assets: [
            {
              ...balance,
              account_id: "a-cash",
              code: "1000",
              name: "Cash",
              nature: "asset",
              report_group: "assets",
              debit: "100.00",
              credit: "0.00",
            },
          ],
          liabilities: [],
          equity: [],
          current_result: "0.00",
          total_assets: "100.00",
          total_liabilities_and_equity: "100.00",
        })
      }
      if (url.includes("/api/reports/stock-valuation")) {
        return json({
          location_context: {
            id: "loc_current_shop",
            code: "MAIN",
            name: "Current shop",
            allocation_status: "persisted_location_routing",
          },
          locations: [],
          devices: [],
          accessories: [],
          device_total: "0.00",
          accessory_total: "0.00",
          total: "0.00",
        })
      }
      if (url.includes("/api/reports/ar")) return json([])
      if (url.includes("/api/reports/ap")) return json([])
      if (url.includes("/api/reports/general-ledger")) return json([])
      if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
        return json([
          {
            id: "per1",
            name: "January",
            starts_on: "2026-01-01",
            ends_on: "2026-01-31",
          },
        ])
      if (url.endsWith("/api/accounts"))
        return json([
          {
            id: "acc-opex",
            code: "6100",
            name: "Operating expense",
            nature: "expense",
            report_group: "operating_expense",
            account_purpose: "opex",
            is_control: false,
            manual_posting_allowed: true,
            is_system: true,
            is_active: true,
          },
        ])
      if (url.endsWith("/api/variants")) return json([])
      if (url.endsWith("/api/catalog/unit-profiles")) return json([])
      if (url.endsWith("/api/parties")) return json([])
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
}

describe("AccountingWorkspace", () => {
  it("locks the view tabs during period creation and frees them after rejection", async () => {
    let resolveCreate: ((response: Response) => void) | undefined
    const createResponse = new Promise<Response>((resolve) => {
      resolveCreate = resolve
    })
    mockBooksApi((url, init) =>
      url.endsWith("/api/periods") && init?.method === "POST"
        ? createResponse
        : null
    )
    const user = userEvent.setup()
    renderAccounting({ task: "new-period" })
    // The link's task opens Open books in the Periods register's peek.
    const sheet = await screen.findByRole("complementary", {
      name: "Open books",
    })
    expect(viewTab("Periods")).toHaveAttribute("aria-selected", "true")
    const nameInput = within(sheet).getByLabelText("Name")
    await waitFor(() => expect(nameInput).not.toHaveValue(""))
    await user.clear(nameInput)
    await user.type(nameInput, "February")
    await pickCalendarDate(
      user,
      within(sheet).getByLabelText("Starts"),
      "2026-02-01"
    )
    await pickCalendarDate(
      user,
      within(sheet).getByLabelText("Ends"),
      "2026-02-28"
    )
    await user.click(
      within(sheet).getByRole("button", { name: "Open the books" })
    )
    expect(viewTab("Accounts")).toHaveAttribute("aria-disabled", "true")
    expect(within(sheet).getByLabelText("Name")).toBeDisabled()
    if (!resolveCreate) throw new Error("Period response resolver missing")
    resolveCreate(
      json({ error: { code: "overlap", message: "Date range overlaps" } }, 409)
    )
    expect(
      await within(sheet).findByText("Date range overlaps")
    ).toBeInTheDocument()
    expect(within(sheet).getByLabelText("Name")).toHaveValue("February")
    await waitFor(() =>
      expect(viewTab("Accounts")).not.toHaveAttribute("aria-disabled", "true")
    )
  })

  it("opens the period a link names in the side peek, with the view tabs in place", async () => {
    mockBooksApi((url) =>
      url.endsWith("/api/periods")
        ? json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
              status: "closed",
            },
          ])
        : null
    )
    renderAccounting({ view: "periods", period: "per1" })
    const peek = await screen.findByRole("complementary", {
      name: "January, period page",
    })
    // Reopening stays an explicit button, not a cell edit.
    expect(
      await within(peek).findByRole("button", { name: "Reopen the books" })
    ).toBeEnabled()
    expect(viewTab("Periods")).toHaveAttribute("aria-selected", "true")
    expect(
      screen.getByRole("button", { name: "Open books" })
    ).toBeInTheDocument()
  })

  it("loads only the selected report and switches statement canvases", async () => {
    const requestedReports: string[] = []
    mockBooksApi((url) => {
      if (url.includes("/api/reports/")) requestedReports.push(url)
      return null
    })
    const user = userEvent.setup()
    renderAccounting()

    expect(
      await screen.findByText("Debits and credits match")
    ).toBeInTheDocument()
    expect(requestedReports).toEqual([
      expect.stringContaining("/api/reports/trial-balance"),
    ])

    await user.click(screen.getByLabelText("Report"))
    await user.click(
      await screen.findByRole("option", { name: "Profit and loss" })
    )
    expect(await screen.findByText("Income")).toBeInTheDocument()
    expect(screen.getByText("4000")).toBeInTheDocument()
    expect(currentSearch().report).toBe("profit_loss")

    await user.click(screen.getByLabelText("Report"))
    await user.click(
      await screen.findByRole("option", { name: "Balance sheet" })
    )
    expect(await screen.findByText("Assets")).toBeInTheDocument()
    expect(screen.getByText("1000")).toBeInTheDocument()

    await user.click(screen.getByLabelText("Report"))
    await user.click(
      await screen.findByRole("option", { name: "Stock valuation" })
    )
    expect(await screen.findByText("Current shop")).toBeInTheDocument()
    expect(
      screen.getByText("Stock changes are recorded against this shop location")
    ).toBeVisible()
    expect(screen.getByText("MAIN")).toBeVisible()
    expect(requestedReports).toHaveLength(4)
  })

  it("shows a recoverable error for malformed report data", async () => {
    mockBooksApi((url) => {
      if (url.includes("/api/reports/trial-balance")) return json([])
      return null
    })
    renderAccounting()

    expect(
      await screen.findByText("Report data is unavailable")
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Some balances are missing.*not counted as zero/i)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
  })

  it("waits for Apply before changing a date-scoped report", async () => {
    const pnlUrls: string[] = []
    mockBooksApi((url) => {
      if (url.includes("/api/reports/profit-and-loss")) pnlUrls.push(url)
      return null
    })
    const user = userEvent.setup()
    renderAccounting()

    await user.click(await screen.findByLabelText("Report"))
    await user.click(
      await screen.findByRole("option", { name: "Profit and loss" })
    )
    await screen.findByText("Net result")
    expect(pnlUrls).toHaveLength(1)

    await user.click(screen.getByLabelText("From"))
    const firstCalendarDays = within(screen.getByRole("grid")).getAllByRole(
      "button"
    )
    const fromDay = firstCalendarDays[7]
    const fromDate = fromDay.dataset.day!
    await user.click(fromDay)
    expect(screen.getByLabelText("From")).not.toHaveTextContent("Any date")

    await user.click(screen.getByLabelText("From"))
    await user.click(screen.getByRole("button", { name: "Clear date" }))
    expect(screen.getByLabelText("From")).toHaveTextContent("Any date")

    await user.click(screen.getByLabelText("From"))
    await user.click(
      within(screen.getByRole("grid"))
        .getAllByRole("button")
        .find((button) => button.dataset.day === fromDate)!
    )
    await user.click(screen.getByLabelText("To"))
    const lastCalendarDays = within(screen.getByRole("grid")).getAllByRole(
      "button"
    )
    const toDay = lastCalendarDays.at(-8)!
    const toDate = toDay.dataset.day!
    await user.click(toDay)
    expect(pnlUrls).toHaveLength(1)
    const apply = screen.getByRole("button", { name: "Apply" })
    expect(apply).toBeEnabled()
    await user.click(apply)
    await waitFor(() => expect(pnlUrls).toHaveLength(2))
    expect(pnlUrls[1]).toContain(`from_date=${fromDate}`)
    expect(pnlUrls[1]).toContain(`to_date=${toDate}`)
    // The applied range is in the URL, so a link or reload opens it again.
    expect(currentSearch()).toMatchObject({
      report: "profit_loss",
      from: fromDate,
      to: toDate,
    })
  })

  it("opens the report and dates a link names", async () => {
    const pnlUrls: string[] = []
    mockBooksApi((url) => {
      if (url.includes("/api/reports/profit-and-loss")) pnlUrls.push(url)
      return null
    })
    renderAccounting({
      report: "profit_loss",
      from: "2026-01-01",
      to: "2026-01-31",
    })

    expect(await screen.findByText("Net result")).toBeInTheDocument()
    expect(pnlUrls).toHaveLength(1)
    expect(pnlUrls[0]).toContain("from_date=2026-01-01")
    expect(pnlUrls[0]).toContain("to_date=2026-01-31")
    expect(screen.getByLabelText("Report")).toHaveTextContent("Profit and loss")
    expect(screen.getByLabelText("From")).not.toHaveTextContent("Any date")
    expect(screen.getByLabelText("To")).not.toHaveTextContent("Any date")
  })

  it("opens a ledger account a link names without Apply", async () => {
    const glUrls: string[] = []
    mockBooksApi((url) => {
      if (url.includes("/api/reports/general-ledger")) {
        glUrls.push(url)
        return json([])
      }
      return null
    })
    renderAccounting({ report: "general_ledger", ledger: "acc-opex" })

    await waitFor(() =>
      expect(glUrls.some((url) => url.includes("account_id=acc-opex"))).toBe(
        true
      )
    )
    expect(screen.queryByText("Choose an account")).toBeNull()
  })

  it("drops the report from the URL when another section opens", async () => {
    mockBooksApi()
    const user = userEvent.setup()
    renderAccounting({ report: "balance_sheet", asOf: "2026-01-31" })

    expect(await screen.findByText("Assets")).toBeInTheDocument()
    await user.click(viewTab("Accounts"))
    expect(currentSearch()).not.toHaveProperty("report")
    expect(currentSearch()).not.toHaveProperty("asOf")
  })

  it("creates an account from the accounts form", async () => {
    const created: unknown[] = []
    const utilities = {
      id: "new-acc",
      code: "6110",
      name: "Utilities",
      nature: "expense",
      report_group: "operating_expense",
      account_purpose: "utilities",
      is_control: false,
      manual_posting_allowed: true,
      is_system: false,
      is_active: true,
    }
    mockBooksApi((url, init) => {
      if (url.endsWith("/api/accounts") && init?.method === "POST") {
        created.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
        return json(utilities)
      }
      // Once saved, the chart of accounts holds the new account.
      if (url.endsWith("/api/accounts") && created.length)
        return json([utilities])
      return null
    })
    const user = userEvent.setup()
    renderAccounting()
    await user.click(viewTab("Accounts"))
    expect(await screen.findByText("opex")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "New account" }))
    const sheet = await screen.findByRole("complementary", {
      name: "New account",
    })
    expect(within(sheet).getByText(/Use a unique purpose/i)).toBeInTheDocument()
    await user.type(within(sheet).getByLabelText("Code"), "6110")
    await user.type(within(sheet).getByLabelText("Name"), "Utilities")
    await user.type(within(sheet).getByLabelText("Purpose"), "utilities")
    const reportGroup = within(sheet).getByLabelText("Report group")
    expect(reportGroup).toHaveTextContent("Operating expenses")
    await user.click(reportGroup)
    expect(
      (await screen.findAllByRole("option")).map((option) =>
        option.textContent?.trim()
      )
    ).toEqual(["Cost of sales", "Operating expenses"])
    await user.click(screen.getByRole("option", { name: "Cost of sales" }))
    expect(reportGroup).toHaveTextContent("Cost of sales")
    await user.click(
      within(sheet).getByRole("button", { name: "Save account" })
    )
    await waitFor(() => expect(created).toHaveLength(1))
    expect(created[0]).toMatchObject({
      code: "6110",
      name: "Utilities",
      nature: "expense",
      report_group: "cogs",
      account_purpose: "utilities",
    })
    expect(created[0]).not.toMatchObject({ account_purpose: "opex" })
    // The saved account opens in the side peek, so its details can be
    // checked at once.
    expect(
      await screen.findByRole("complementary", {
        name: "Utilities, account page",
      })
    ).toBeInTheDocument()
  })

  it("sends the operating expenses group by default for a new account", async () => {
    const created: unknown[] = []
    mockBooksApi((url, init) => {
      if (url.endsWith("/api/accounts") && init?.method === "POST") {
        created.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
        return json({ error: { code: "conflict", message: "Taken" } }, 409)
      }
      return null
    })
    const user = userEvent.setup()
    renderAccounting({ view: "accounts", task: "new-account" })
    const sheet = await screen.findByRole("complementary", {
      name: "New account",
    })
    await user.type(within(sheet).getByLabelText("Code"), "6120")
    await user.type(within(sheet).getByLabelText("Name"), "Rent")
    await user.type(within(sheet).getByLabelText("Purpose"), "rent")
    await user.click(
      within(sheet).getByRole("button", { name: "Save account" })
    )
    await waitFor(() => expect(created).toHaveLength(1))
    expect(created[0]).toMatchObject({ report_group: "operating_expenses" })
  })

  it("validates a packed opening-stock line, freezes it after an unknown outcome and resends it unchanged", async () => {
    const conversions: unknown[] = []
    const openings: Record<string, unknown>[] = []
    mockBooksApi((url, init) => {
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
      if (url.endsWith("/api/opening-balances") && init?.method === "POST") {
        openings.push(
          (typeof init.body === "string"
            ? JSON.parse(init.body)
            : {}) as Record<string, unknown>
        )
        return openings.length === 1
          ? json({ error: { code: "internal", message: "write failed" } }, 500)
          : json({ doc_number: "OB-1" })
      }
      return null
    })
    const user = userEvent.setup()
    const { queryClient } = renderAccounting()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    await user.click(viewTab("Opening balances"))
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText("Opening accessory"))
    await user.click(await screen.findByRole("option", { name: /QA-ACC/ }))
    await user.click(screen.getByLabelText("Unit"))
    await user.click(
      await screen.findByRole("option", { name: /Box \(box\) · 12\/1 ea/ })
    )
    await user.type(screen.getByLabelText(/Accessory quantity/), "2")
    await user.type(screen.getByLabelText(/Accessory unit cost/), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    // The account picker stays disabled until the chart of accounts loads.
    await waitFor(() =>
      expect(screen.getByLabelText("Account 1")).toBeEnabled()
    )
    await user.click(screen.getByLabelText("Account 1"))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
    await user.clear(screen.getByLabelText("Credit 1"))
    await user.type(screen.getByLabelText("Credit 1"), "200")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Post opening" }))

    await waitFor(() => expect(openings).toHaveLength(1))
    expect(conversions).toEqual([
      { pack_version_id: "pack-box", quantity: "2" },
    ])
    expect(openings[0]).toMatchObject({
      period_id: "per1",
      accessories: [
        {
          variant_id: "v-acc",
          quantity: "2",
          unit_cost: "100.00",
          pack_version_id: "pack-box",
        },
      ],
      lines: [
        {
          account_id: "acc-opex",
          debit: "0.00",
          credit: "200.00",
        },
      ],
    })
    const retry = await screen.findByRole("button", { name: "Retry opening" })
    expect(
      screen.getByText(/We couldn.t confirm this was saved/)
    ).toBeInTheDocument()
    // The attempt cannot be abandoned or edited while its outcome is unknown.
    expect(viewTab("Reports")).toHaveAttribute("aria-disabled", "true")
    await user.click(retry)
    await waitFor(() => expect(openings).toHaveLength(2))
    expect(openings[1]).toEqual(openings[0])
    expect(await screen.findByText("Opening balances posted")).toBeVisible()
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey)
    expect(keys).toContainEqual(businessQueryKey(["inventory"]))
    expect(keys).toContainEqual(businessQueryKey(["reports"]))
  })

  it("takes a dual-SIM opening device's two IMEIs and stops the same one twice", async () => {
    const openings: Record<string, unknown>[] = []
    mockBooksApi((url, init) => {
      if (url.endsWith("/api/variants")) {
        return json([
          {
            id: "v-phone",
            product_id: "p1",
            sku: "QA-PHONE",
            name: "Phone",
            tracking_mode: "serialized",
            condition_default: "new",
            required_identifier_kind: "imei",
            is_active: true,
          },
        ])
      }
      if (url.endsWith("/api/opening-balances") && init?.method === "POST") {
        openings.push(
          (typeof init.body === "string"
            ? JSON.parse(init.body)
            : {}) as Record<string, unknown>
        )
        return json({ doc_number: "OB-2" })
      }
      return null
    })
    const user = userEvent.setup()
    renderAccounting()
    await user.click(viewTab("Opening balances"))
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText("Opening device"))
    await user.click(await screen.findByRole("option", { name: "QA-PHONE" }))
    await user.type(screen.getByLabelText("IMEI 1"), "490154203237518")
    await user.type(screen.getByLabelText("IMEI 2"), "490154203237518")
    await user.type(screen.getByLabelText("Device cost"), "900")

    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(
      screen.getByText("IMEI 1 and IMEI 2 are the same. Enter the second IMEI.")
    ).toBeVisible()

    await user.clear(screen.getByLabelText("IMEI 2"))
    await user.type(screen.getByLabelText("IMEI 2"), "356938035643809")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Post opening" }))

    await waitFor(() => expect(openings).toHaveLength(1))
    expect(openings[0]).toMatchObject({
      devices: [
        {
          variant_id: "v-phone",
          unit_cost: "900.00",
          identifiers: [
            { identifier_type: "imei", value: "490154203237518" },
            { identifier_type: "imei", value: "356938035643809" },
          ],
        },
      ],
    })
  })

  it("records a used serial-tracked opening device with its manufacturer", async () => {
    const openings: Record<string, unknown>[] = []
    mockBooksApi((url, init) => {
      if (url.endsWith("/api/variants")) {
        return json([
          {
            id: "v-laptop",
            product_id: "p1",
            sku: "QA-LAPTOP",
            name: "Laptop",
            tracking_mode: "serialized",
            condition_default: "used",
            required_identifier_kind: "serial",
            is_active: true,
          },
        ])
      }
      if (url.endsWith("/api/opening-balances") && init?.method === "POST") {
        openings.push(
          (typeof init.body === "string"
            ? JSON.parse(init.body)
            : {}) as Record<string, unknown>
        )
        return json({ doc_number: "OB-3" })
      }
      return null
    })
    const user = userEvent.setup()
    renderAccounting()
    await user.click(viewTab("Opening balances"))
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText("Opening device"))
    await user.click(await screen.findByRole("option", { name: "QA-LAPTOP" }))
    // The device's serial tracking replaces the IMEI fields.
    expect(screen.queryByLabelText("IMEI 1")).toBeNull()
    expect(screen.getByLabelText("Device condition")).toHaveTextContent("Used")
    await user.click(screen.getByLabelText("Device condition"))
    await user.click(await screen.findByRole("option", { name: "Refurbished" }))
    await user.type(screen.getByLabelText("Serial number"), "C02XK1ABJG5H")
    await user.type(screen.getByLabelText("Device cost"), "1500")

    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(
      screen.getByText("A serial number needs the make or brand it belongs to.")
    ).toBeVisible()

    await user.type(screen.getByLabelText("Manufacturer"), "Apple")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Post opening" }))

    await waitFor(() => expect(openings).toHaveLength(1))
    expect(openings[0]).toMatchObject({
      devices: [
        {
          variant_id: "v-laptop",
          condition: "refurbished",
          unit_cost: "1500.00",
          identifiers: [
            {
              identifier_type: "serial",
              value: "C02XK1ABJG5H",
              manufacturer_scope: "Apple",
            },
          ],
        },
      ],
    })
  })

  it("shows general ledger lines on their business date", async () => {
    mockBooksApi((url) => {
      if (url.includes("/api/reports/general-ledger")) {
        return json([
          {
            // Recorded 31 Oct UTC, which is 1 Nov in the shop.
            transaction_date: "2026-11-01",
            transaction_sequence: 1,
            transaction_date_source: "explicit",
            posted_at: "2026-10-31T21:40:00Z",
            journal_id: "j1",
            document_id: "d1",
            account_id: "acc-opex",
            debit: "25.00",
            credit: "0.00",
            memo: "Late expense",
          },
        ])
      }
      return null
    })
    const user = userEvent.setup()
    renderAccounting()
    await user.click(await screen.findByLabelText("Report"))
    await user.click(
      await screen.findByRole("option", { name: "General ledger" })
    )
    expect(await screen.findByText("Choose an account")).toBeInTheDocument()
    await user.click(screen.getByLabelText("General ledger account"))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
    await user.click(screen.getByRole("button", { name: "Apply" }))

    expect(await screen.findByText("1 Nov 2026")).toBeInTheDocument()
    expect(screen.queryByText("2026-10-31T21:40:00Z")).toBeNull()
  })

  it("filters GL by selected account id from labeled picker", async () => {
    const glUrls: string[] = []
    mockBooksApi((url) => {
      if (url.includes("/api/reports/general-ledger")) {
        glUrls.push(url)
        return json([])
      }
      return null
    })
    const user = userEvent.setup()
    renderAccounting()
    await user.click(await screen.findByLabelText("Report"))
    await user.click(
      await screen.findByRole("option", { name: "General ledger" })
    )
    expect(await screen.findByText("Choose an account")).toBeInTheDocument()
    await user.click(screen.getByLabelText("General ledger account"))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
    expect(glUrls).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Apply" }))
    await waitFor(() =>
      expect(glUrls.some((url) => url.includes("account_id=acc-opex"))).toBe(
        true
      )
    )
    expect(screen.getByLabelText("General ledger account")).toHaveTextContent(
      "6100 Operating expense"
    )
    expect(
      screen.getByLabelText("General ledger account")
    ).not.toHaveTextContent("acc-opex")
    expect(currentSearch()).toMatchObject({
      report: "general_ledger",
      ledger: "acc-opex",
    })
  })
})

type JournalTestCommand = {
  idempotency_key: string
  period_id: string
  memo: string
  lines: { account_id: string; debit: string; credit: string }[]
}

function stubJournalAttempts() {
  const posts: {
    body: JournalTestCommand
    rawBody: string
    business: string | null
  }[] = []
  const gates: {
    resolve: (response: Response) => void
    reject: (error: Error) => void
  }[] = []
  mockBooksApi((url, init) => {
    if (!url.endsWith("/api/journals") || init?.method !== "POST") return null
    if (typeof init.body !== "string")
      throw new Error("Journal POST body missing")
    posts.push({
      body: JSON.parse(init.body) as JournalTestCommand,
      rawBody: init.body,
      business: new Headers(init.headers).get("X-Kawave-Expected-Business"),
    })
    return new Promise<Response>((resolve, reject) =>
      gates.push({ resolve, reject })
    )
  })
  return { posts, gates }
}

function postedJournal(body: JournalTestCommand, id = "journal-confirmed") {
  return {
    id,
    document_id: `${id}-document`,
    period_id: body.period_id,
    memo: body.memo,
    posted_at: "2026-01-15T09:00:00Z",
    lines: body.lines.map((line, index) => ({
      ...line,
      line_no: index + 1,
      party_id: null,
      memo: "",
    })),
  }
}

async function prepareJournal(
  user: ReturnType<typeof userEvent.setup>,
  amount = "100.01"
) {
  await user.click(await screen.findByRole("tab", { name: "Manual journal" }))
  await user.click(await screen.findByLabelText("Accounting period"))
  await user.click(await screen.findByRole("option", { name: /January/ }))
  for (const label of ["Account 1", "Account 2"]) {
    await user.click(screen.getByLabelText(label))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
  }
  fireEvent.change(screen.getByLabelText("Memo"), {
    target: { value: "Kept journal" },
  })
  fireEvent.change(screen.getByLabelText("Debit 1"), {
    target: { value: amount },
  })
  fireEvent.change(screen.getByLabelText("Credit 2"), {
    target: { value: amount },
  })
  await user.click(screen.getByRole("button", { name: "Continue" }))
  expect(screen.getByRole("heading", { name: "Review journal" })).toBeVisible()
}

function expectJournalLocked() {
  expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
  expect(viewTab("Reports")).toHaveAttribute("aria-disabled", "true")
  expect(screen.getByRole("heading", { name: "Review journal" })).toBeVisible()
  expect(screen.queryByLabelText("Debit 1")).not.toBeInTheDocument()
}

function JournalSessionObserver({
  client,
  onObserve,
}: {
  client: QueryClient
  onObserve: (client: QueryClient) => void
}) {
  useEffect(() => onObserve(client), [client, onObserve])
  return (
    <SidebarProvider>
      <AccountingHarness />
    </SidebarProvider>
  )
}

describe("Manual journal retained command recovery", () => {
  it("reviews loaded period and account names without extra requests and freezes them with the exact retry payload", async () => {
    const ledger = stubJournalAttempts()
    const user = userEvent.setup()
    const { queryClient } = renderAccounting()
    await prepareJournal(user)
    const review = screen.getByRole("region", { name: "Check before saving" })
    expect(within(review).getByText("January")).toBeVisible()
    expect(within(review).getAllByText("Operating expense")).toHaveLength(2)
    for (const code of within(review).getAllByText("6100")) {
      expect(code).toHaveAttribute("dir", "ltr")
    }
    expect(within(review).getByText("per1")).toHaveAttribute("dir", "ltr")
    for (const id of within(review).getAllByText("acc-opex")) {
      expect(id).toHaveAttribute("dir", "ltr")
    }
    const directoryReads = () =>
      vi.mocked(fetch).mock.calls.filter(([input]) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url
        return (
          url.endsWith("/api/accounts") ||
          url.endsWith("/api/periods/open") ||
          url.endsWith("/api/periods")
        )
      })
    expect(directoryReads()).toHaveLength(2)
    await user.click(screen.getByRole("button", { name: "Post journal" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "per1",
      memo: "Kept journal",
      lines: [
        { account_id: "acc-opex", debit: "100.01", credit: "0.00" },
        { account_id: "acc-opex", debit: "0.00", credit: "100.01" },
      ],
    })
    await act(async () =>
      ledger.gates[0].reject(new TypeError("lost after dispatch"))
    )
    await screen.findByRole("button", { name: "Try again" })
    act(() => {
      queryClient.setQueryData(keys.openPeriods, [])
      queryClient.setQueryData(keys.periods, [])
      queryClient.setQueryData(keys.accounts, [])
    })
    expect(within(review).getByText("January")).toBeVisible()
    expect(within(review).getAllByText("Operating expense")).toHaveLength(2)
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    expect(ledger.posts[1].rawBody).toBe(ledger.posts[0].rawBody)
    expect(directoryReads()).toHaveLength(2)
    await act(async () =>
      ledger.gates[1].resolve(json(postedJournal(ledger.posts[1].body)))
    )
    expect(await screen.findByText("Journal posted")).toBeVisible()
    expect(screen.getByText(/as the posted record/)).toBeVisible()
    expect(screen.queryByText(/server truth/)).not.toBeInTheDocument()
  })

  it("keeps canonical review IDs when the failed directory has no loaded names", async () => {
    const ledger = stubJournalAttempts()
    const user = userEvent.setup()
    const { queryClient } = renderAccounting()
    await prepareJournal(user)
    act(() => {
      for (const queryKey of [keys.openPeriods, keys.accounts]) {
        queryClient.setQueryData(queryKey, [])
        queryClient
          .getQueryCache()
          .find({ queryKey })
          ?.setState({
            status: "error",
            error: new Error("Directory unavailable"),
          })
      }
    })
    const review = screen.getByRole("region", {
      name: "Check before saving",
    })
    await waitFor(() => {
      expect(within(review).queryByText("January")).not.toBeInTheDocument()
      expect(
        within(review).queryByText("Operating expense")
      ).not.toBeInTheDocument()
    })
    expect(within(review).getByText("per1")).toHaveAttribute("dir", "ltr")
    expect(within(review).getAllByText("acc-opex")).toHaveLength(2)
    expect(ledger.posts).toHaveLength(0)
  })

  it("claims one same-turn dispatch and blocks stale root and step Back handlers", async () => {
    const ledger = stubJournalAttempts()
    const user = userEvent.setup()
    renderAccounting()
    await prepareJournal(user)
    const post = screen.getByRole("button", { name: "Post journal" })
    const stepBack = screen.getByRole("button", { name: "Back" })
    const rootBack = viewTab("Reports")
    act(() => {
      post.click()
      stepBack.click()
      rootBack.click()
      post.click()
    })
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expectJournalLocked()
    await act(async () =>
      ledger.gates[0].resolve(json(postedJournal(ledger.posts[0].body)))
    )
    expect(await screen.findByText("Journal posted")).toBeVisible()
    expect(rootBack).toBeEnabled()
  })

  it("retains exact large QAR amounts, review facts and serialized command through explicit retry, then rotates the key after success", async () => {
    const ledger = stubJournalAttempts()
    const user = userEvent.setup()
    const { queryClient } = renderAccounting()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    await prepareJournal(user, "9007199254740993.1")
    await user.click(screen.getByRole("button", { name: "Post journal" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toMatchObject({
      period_id: "per1",
      memo: "Kept journal",
      lines: [
        {
          account_id: "acc-opex",
          debit: "9007199254740993.10",
          credit: "0.00",
        },
        {
          account_id: "acc-opex",
          debit: "0.00",
          credit: "9007199254740993.10",
        },
      ],
    })
    await act(async () =>
      ledger.gates[0].reject(new TypeError("Connection lost after dispatch"))
    )
    expect(
      await screen.findByText("We couldn't confirm the entry was saved")
    ).toBeVisible()
    expectJournalLocked()
    expect(screen.getByText("Kept journal")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(viewTab("Reports"))
    expectJournalLocked()
    const retry = screen.getByRole("button", { name: "Try again" })
    act(() => {
      retry.click()
      retry.click()
    })
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    expect(ledger.posts[1].rawBody).toBe(ledger.posts[0].rawBody)
    expectJournalLocked()
    await act(async () =>
      ledger.gates[1].resolve(json(postedJournal(ledger.posts[1].body)))
    )
    expect(await screen.findByText("Journal posted")).toBeVisible()
    // Reports and balances are refreshed by the posted journal.
    await waitFor(() =>
      expect(
        invalidate.mock.calls.map(([filters]) => filters?.queryKey)
      ).toContainEqual(businessQueryKey(["reports"]))
    )
    await user.click(
      screen.getByRole("button", { name: "Post another journal" })
    )
    expect(screen.getByLabelText("Debit 1")).toHaveValue("9007199254740993.1")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Post journal" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(3))
    expect(ledger.posts[2].body.idempotency_key).not.toBe(
      ledger.posts[0].body.idempotency_key
    )
    // A server failure keeps the same key on retry; success rotates it.
    await act(async () =>
      ledger.gates[2].resolve(
        json({ error: { code: "internal", message: "write failed" } }, 500)
      )
    )
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(4))
    expect(ledger.posts[3].body.idempotency_key).toBe(
      ledger.posts[2].body.idempotency_key
    )
    await act(async () =>
      ledger.gates[3].resolve(
        json(postedJournal(ledger.posts[3].body, "second-journal"))
      )
    )
    expect(await screen.findByText("Journal posted")).toBeVisible()
    await user.click(
      screen.getByRole("button", { name: "Post another journal" })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Post journal" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(5))
    expect(ledger.posts[4].body.idempotency_key).not.toBe(
      ledger.posts[2].body.idempotency_key
    )
    await act(async () =>
      ledger.gates[4].resolve(
        json(postedJournal(ledger.posts[4].body, "third-journal"))
      )
    )
  })

  it("allows editing after an initial rejection but keeps earlier uncertainty after a retry rejection", async () => {
    let ledger = stubJournalAttempts()
    const user = userEvent.setup()
    const view = renderAccounting()
    await prepareJournal(user)
    await user.click(screen.getByRole("button", { name: "Post journal" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    await act(async () =>
      ledger.gates[0].resolve(
        json(
          {
            error: {
              code: "period_closed",
              message: "Journal rejected by server",
            },
          },
          409
        )
      )
    )
    expect(await screen.findByText("Entry not saved")).toBeVisible()
    expect(
      screen.getByText(new RegExp("Journal rejected by server"))
    ).toBeVisible()
    expect(viewTab("Reports")).not.toHaveAttribute("aria-disabled", "true")
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Memo")).toHaveValue("Kept journal")
    fireEvent.change(screen.getByLabelText("Memo"), {
      target: { value: "Corrected journal" },
    })
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Post journal" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    expect(ledger.posts[1].body.memo).toBe("Corrected journal")
    await act(async () =>
      ledger.gates[1].resolve(json(postedJournal(ledger.posts[1].body)))
    )
    expect(await screen.findByText("Journal posted")).toBeVisible()
    view.unmount()

    ledger = stubJournalAttempts()
    renderAccounting()
    await prepareJournal(user)
    await user.click(screen.getByRole("button", { name: "Post journal" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    await act(async () =>
      ledger.gates[0].resolve(
        json({ error: { code: "internal", message: "Lost result" } }, 500)
      )
    )
    expect(
      await screen.findByText("We couldn't confirm the entry was saved")
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    await act(async () =>
      ledger.gates[1].resolve(
        json({ error: { code: "conflict", message: "Retry rejected" } }, 409)
      )
    )
    expect(
      await screen.findByText("We couldn't confirm the entry was saved")
    ).toBeVisible()
    expectJournalLocked()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(3))
    expect(ledger.posts.map((post) => post.rawBody)).toEqual(
      Array(3).fill(ledger.posts[0].rawBody)
    )
    await act(async () =>
      ledger.gates[2].resolve(json(postedJournal(ledger.posts[2].body)))
    )
  })

  it("keeps an unrecognized response or a malformed success unknown", async () => {
    let ledger = stubJournalAttempts()
    const user = userEvent.setup()
    const view = renderAccounting()
    await prepareJournal(user)
    await user.click(screen.getByRole("button", { name: "Post journal" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    await act(async () =>
      ledger.gates[0].resolve(
        json(
          { error: { code: "idempotency_mismatch", message: "Mismatch" } },
          409
        )
      )
    )
    expect(
      await screen.findByText("We couldn't confirm the entry was saved")
    ).toBeVisible()
    expectJournalLocked()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    expect(ledger.posts[1].rawBody).toBe(ledger.posts[0].rawBody)
    await act(async () =>
      ledger.gates[1].resolve(json(postedJournal(ledger.posts[1].body)))
    )
    view.unmount()

    ledger = stubJournalAttempts()
    renderAccounting()
    await prepareJournal(user)
    await user.click(screen.getByRole("button", { name: "Post journal" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    const wrongPeriod = postedJournal(ledger.posts[0].body)
    wrongPeriod.period_id = "another-period"
    await act(async () => ledger.gates[0].resolve(json(wrongPeriod)))
    expect(
      await screen.findByText("We couldn't confirm the entry was saved")
    ).toBeVisible()
    expect(screen.queryByText("Journal posted")).not.toBeInTheDocument()
    expectJournalLocked()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    expect(ledger.posts[1].rawBody).toBe(ledger.posts[0].rawBody)
    await act(async () =>
      ledger.gates[1].resolve(json(postedJournal(ledger.posts[1].body)))
    )
    expect(await screen.findByText("Journal posted")).toBeVisible()
  })

  it("retires a late A success without unlocking B pending work", async () => {
    const ownerA = {
      id: "u1",
      username: "books",
      role: "accountant" as const,
      current_business: {
        business_id: "journal-biz-a",
        display_name: "Journal A",
      },
    }
    const ownerB = {
      ...ownerA,
      current_business: {
        business_id: "journal-biz-b",
        display_name: "Journal B",
      },
    }
    const ledger = stubJournalAttempts()
    const user = userEvent.setup()
    act(() => sessionRuntime.adopt(ownerA, true))
    const clients: QueryClient[] = []
    const observeClient = (client: QueryClient) => {
      if (!clients.includes(client)) clients.push(client)
    }
    const view = render(
      <SessionWorkspaceBoundary>
        {(client) => (
          <JournalSessionObserver client={client} onObserve={observeClient} />
        )}
      </SessionWorkspaceBoundary>
    )
    try {
      await prepareJournal(user, "11.01")
      await user.click(screen.getByRole("button", { name: "Post journal" }))
      await waitFor(() => expect(ledger.posts).toHaveLength(1))
      act(() => sessionRuntime.adopt(ownerB, true))
      expect(
        await screen.findByRole("tab", { name: "Reports", selected: true })
      ).toBeVisible()
      await prepareJournal(user, "22.02")
      await user.click(screen.getByRole("button", { name: "Post journal" }))
      await waitFor(() => expect(ledger.posts).toHaveLength(2))
      expect(ledger.posts[0].business).toBe("journal-biz-a")
      expect(ledger.posts[1].business).toBe("journal-biz-b")
      expect(ledger.posts[0].body.idempotency_key).not.toBe(
        ledger.posts[1].body.idempotency_key
      )
      await act(async () =>
        ledger.gates[0].resolve(
          json(postedJournal(ledger.posts[0].body, "retired-a-journal"))
        )
      )
      expectJournalLocked()
      expect(screen.getByRole("button", { name: /Posting…/ })).toBeDisabled()
      expect(screen.queryByText("Journal posted")).not.toBeInTheDocument()
      expect(screen.queryByText("Entry not saved")).not.toBeInTheDocument()
      expect(
        screen.queryByText("We couldn't confirm the entry was saved")
      ).not.toBeInTheDocument()
      expect(clients).toHaveLength(2)
      for (const client of clients)
        expect(
          JSON.stringify(
            client
              .getQueryCache()
              .getAll()
              .map((query) => query.state.data)
          )
        ).not.toContain("retired-a-journal")
      await user.click(viewTab("Reports"))
      expectJournalLocked()
      await act(async () =>
        ledger.gates[1].resolve(
          json(postedJournal(ledger.posts[1].body, "current-b-journal"))
        )
      )
      expect(await screen.findByText("Journal posted")).toBeVisible()
      expect(screen.getByText("current-b-journal")).toBeVisible()
    } finally {
      view.unmount()
      act(() => sessionRuntime.adopt(null, true))
    }
  })
})
