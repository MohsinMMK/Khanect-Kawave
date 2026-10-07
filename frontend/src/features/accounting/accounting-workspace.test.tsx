import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { SidebarProvider } from "@/components/ui/sidebar"
import { AccountingWorkspace } from "./accounting-workspace"

vi.mock("@/lib/auth", () => ({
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

function renderAccounting(newPeriodOpen = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <SidebarProvider>
        <AccountingWorkspace newPeriodOpen={newPeriodOpen} />
      </SidebarProvider>
    </QueryClientProvider>
  )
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
  it("finds the single reports action by report name and restores focus", async () => {
    mockBooksApi()
    const user = userEvent.setup()
    renderAccounting()
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Trial balance" })
    ).not.toBeInTheDocument()
    await user.type(
      screen.getByRole("searchbox", { name: "Search accounting actions" }),
      "profit"
    )
    await user.click(screen.getByRole("button", { name: "Financial reports" }))
    expect(
      await screen.findByText("Debits and credits match")
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Back to accounting actions" })
    )
    expect(
      screen.getByRole("button", { name: "Financial reports" })
    ).toHaveFocus()
  })

  it("opens the new-period form for the Home shortcut", async () => {
    mockBooksApi()
    renderAccounting(true)

    expect(
      await screen.findByRole("heading", { name: "Accounting periods" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "New period" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Name")).toBeInTheDocument()
  })

  it("locks accounting Back during period creation and restores it after rejection", async () => {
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
    renderAccounting(true)
    await user.type(await screen.findByLabelText("Name"), "February")
    fireEvent.change(screen.getByLabelText("Starts"), {
      target: { value: "2026-02-01" },
    })
    fireEvent.change(screen.getByLabelText("Ends"), {
      target: { value: "2026-02-28" },
    })
    await user.click(screen.getByRole("button", { name: "Open period" }))
    const back = screen.getByRole("button", {
      name: "Back to accounting actions",
    })
    expect(back).toBeDisabled()
    expect(screen.getByLabelText("Name")).toBeDisabled()
    await user.click(back)
    expect(
      screen.getByRole("heading", { name: "New period" })
    ).toBeInTheDocument()
    if (!resolveCreate) throw new Error("Period response resolver missing")
    resolveCreate(
      json({ error: { code: "overlap", message: "Date range overlaps" } }, 409)
    )
    expect(await screen.findByText("Date range overlaps")).toBeInTheDocument()
    expect(screen.getByLabelText("Name")).toHaveValue("February")
    await waitFor(() => expect(back).toBeEnabled())
    await user.click(back)
    expect(
      screen.getByRole("searchbox", { name: "Search accounting actions" })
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
    await userEvent.click(
      screen.getByRole("button", { name: "Financial reports" })
    )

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

    await user.click(screen.getByLabelText("Report"))
    await user.click(
      await screen.findByRole("option", { name: "Balance sheet" })
    )
    expect(screen.getByText("Assets")).toBeInTheDocument()
    expect(screen.getByText("1000")).toBeInTheDocument()

    await user.click(screen.getByLabelText("Report"))
    await user.click(
      await screen.findByRole("option", { name: "Stock valuation" })
    )
    expect(await screen.findByText("Current shop")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Stock movements are recorded against this shop location"
      )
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
    await userEvent.click(
      screen.getByRole("button", { name: "Financial reports" })
    )

    expect(
      await screen.findByText("Report data is unavailable")
    ).toBeInTheDocument()
    expect(
      screen.getByText(/missing required balances.*not treated as zero/i)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled()
  })

  it("waits for Apply before changing a date-scoped report", async () => {
    const pnlUrls: string[] = []
    mockBooksApi((url) => {
      if (url.includes("/api/reports/profit-and-loss")) pnlUrls.push(url)
      return null
    })
    const user = userEvent.setup()
    renderAccounting()
    await userEvent.click(
      screen.getByRole("button", { name: "Financial reports" })
    )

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
  })

  it("creates an account from the accounts form", async () => {
    const created: unknown[] = []
    mockBooksApi((url, init) => {
      if (url.endsWith("/api/accounts") && init?.method === "POST") {
        created.push(typeof init.body === "string" ? JSON.parse(init.body) : {})
        return json({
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
        })
      }
      return null
    })
    const user = userEvent.setup()
    renderAccounting()
    await user.click(
      await screen.findByRole("button", { name: "Chart of accounts" })
    )
    expect(await screen.findByText("opex")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "New account" }))
    expect(screen.getByText(/Use a unique purpose/i)).toBeInTheDocument()
    await user.type(await screen.findByLabelText("Code"), "6110")
    await user.type(screen.getByLabelText("Name"), "Utilities")
    await user.type(screen.getByLabelText("Purpose"), "utilities")
    await user.click(screen.getByRole("button", { name: "Create account" }))
    await waitFor(() => expect(created).toHaveLength(1))
    expect(created[0]).toMatchObject({
      code: "6110",
      name: "Utilities",
      nature: "expense",
      account_purpose: "utilities",
    })
    expect(created[0]).not.toMatchObject({ account_purpose: "opex" })
  })

  it("retries journal with the same key then rotates after success", async () => {
    const keys: string[] = []
    let posts = 0
    mockBooksApi((url, init) => {
      if (url.endsWith("/api/journals") && init?.method === "POST") {
        posts += 1
        const body = (
          typeof init.body === "string" ? JSON.parse(init.body) : {}
        ) as { idempotency_key: string }
        keys.push(body.idempotency_key)
        if (posts === 1) {
          return json(
            { error: { code: "internal", message: "write failed" } },
            500
          )
        }
        return json({
          id: `je-${posts}`,
          document_id: "d1",
          period_id: "per1",
          memo: "",
          posted_at: "2026-01-01T00:00:00Z",
          lines: [],
        })
      }
      return null
    })
    const user = userEvent.setup()
    renderAccounting()
    await user.click(
      await screen.findByRole("button", { name: "Manual journal" })
    )
    expect(await screen.findByLabelText("Debit 1")).toBeInTheDocument()
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    for (const label of ["Account 1", "Account 2"]) {
      await user.click(screen.getByLabelText(label))
      await user.click(
        await screen.findByRole("option", { name: /6100 Operating expense/ })
      )
    }
    await user.clear(screen.getByLabelText("Debit 1"))
    await user.type(screen.getByLabelText("Debit 1"), "100")
    await user.clear(screen.getByLabelText("Credit 2"))
    await user.type(screen.getByLabelText("Credit 2"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const post = screen.getByRole("button", { name: "Post journal" })
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(1))
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(2))
    expect(await screen.findByText("Journal posted")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Post another journal" })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Post journal" }))
    await waitFor(() => expect(keys).toHaveLength(3))
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).not.toBe(keys[0])
  })

  it("validates and submits a packed opening-stock line", async () => {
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
        return json({ doc_number: "OB-1" })
      }
      return null
    })
    const user = userEvent.setup()
    renderAccounting()
    await user.click(
      await screen.findByRole("button", { name: "Opening balances" })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText("Opening accessory"))
    await user.click(await screen.findByRole("option", { name: /QA-ACC/ }))
    await user.click(screen.getByLabelText("Transaction unit"))
    await user.click(
      await screen.findByRole("option", { name: /Box \(box\) · 12\/1 ea/ })
    )
    await user.type(screen.getByLabelText(/Accessory qty/), "2")
    await user.type(screen.getByLabelText(/Accessory unit cost/), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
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
    expect(await screen.findByText("Opening balances posted")).toBeVisible()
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
    await userEvent.click(
      screen.getByRole("button", { name: "Financial reports" })
    )
    await user.click(await screen.findByLabelText("Report"))
    await user.click(
      await screen.findByRole("option", { name: "General ledger" })
    )
    expect(await screen.findByText("Choose an account")).toBeInTheDocument()
    await user.click(screen.getByLabelText("GL account"))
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
    expect(screen.getByLabelText("GL account")).toHaveTextContent(
      "6100 Operating expense"
    )
    expect(screen.getByLabelText("GL account")).not.toHaveTextContent(
      "acc-opex"
    )
  })
})
