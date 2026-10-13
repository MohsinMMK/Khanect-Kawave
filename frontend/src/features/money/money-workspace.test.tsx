import { hasRetainedPosting } from "@/components/command-palette/retained-posting-guard"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  expenseAccount,
  json,
  renderMoney,
  restoreViewport,
  utilitiesAccount,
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

afterEach(() => {
  vi.unstubAllGlobals()
  restoreViewport()
  sessionRuntime.adopt(null, true)
})

describe("MoneyWorkspace", () => {
  it("protects an edited mobile drawer and clears a discarded expense", async () => {
    vi.stubGlobal("innerWidth", 390)
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([]))
    )
    const user = userEvent.setup()
    renderMoney()
    await user.click(screen.getByRole("button", { name: /^Record expense/ }))
    expect(screen.getByRole("dialog", { name: "Record expense" })).toBeVisible()
    await user.type(screen.getByLabelText("Amount"), "25")
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.getByRole("alertdialog")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByLabelText("Amount")).toHaveValue("25")
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.click(screen.getByRole("button", { name: "Discard" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: /^Record expense/ }))
    expect(screen.getByLabelText("Amount")).toHaveValue("")
  })

  it("shows all action groups without tabs on mobile and retains search", async () => {
    vi.stubGlobal("innerWidth", 390)
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([]))
    )
    const user = userEvent.setup()
    renderMoney()
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(screen.queryByRole("tabpanel")).not.toBeInTheDocument()
    for (const name of ["Money in", "Money out", "Till & card payouts"]) {
      expect(screen.getByRole("heading", { name })).toBeVisible()
    }
    await user.click(
      screen.getByRole("button", { name: "Search money actions" })
    )
    await user.type(
      screen.getByRole("searchbox", { name: "Search money actions" }),
      "supplier"
    )
    expect(screen.getByRole("button", { name: /^Pay supplier/ })).toBeVisible()
    expect(
      screen.getByRole("button", { name: /^Receive supplier advance refund/ })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: /^Till/ })
    ).not.toBeInTheDocument()
  })

  it("searches available actions across directions and restores row focus", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/accounts")) return json([expenseAccount])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney()

    const directory = screen.getByRole("region", { name: "Money actions" })
    expect(directory).toHaveClass("w-full", "min-w-0")
    expect(directory).not.toHaveClass("max-w-5xl")

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Take customer payment/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Pay supplier/ })
    ).toBeInTheDocument()

    const search = screen.getByRole("searchbox", {
      name: "Search money actions",
    })
    await user.type(search, "supplier")
    expect(
      screen.getByRole("button", { name: /Receive supplier advance refund/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Pay supplier/ })
    ).toBeInTheDocument()

    await user.clear(search)
    const deposit = screen.getByRole("button", {
      name: /Take customer deposit/,
    })
    await user.click(deposit)
    expect(
      screen.getByRole("heading", { name: "Take customer deposit" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Choose customer" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Refund customer deposit" })
    ).not.toBeInTheDocument()
    expect(screen.queryAllByRole("tab")).toHaveLength(0)

    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(
      screen.getByRole("button", { name: /Take customer deposit/ })
    ).toHaveFocus()

    await user.type(
      screen.getByRole("searchbox", { name: "Search money actions" }),
      "not a real task"
    )
    expect(
      screen.getByRole("heading", { name: "No matching money actions" })
    ).toBeInTheDocument()
  })

  it("keeps legacy task deep links working", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/parties")) return json([])
        return json([])
      })
    )

    renderMoney("payment")
    expect(
      await screen.findByRole("heading", { name: "Pay supplier" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Choose supplier" })
    ).toBeInTheDocument()
  })

  it("blocks return while a receipt is posting and ends on explicit completion", async () => {
    let resolveReceipt: ((response: Response) => void) | undefined
    const pendingReceipt = new Promise<Response>((resolve) => {
      resolveReceipt = resolve
    })
    const receiptPosts: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open")) {
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        }
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.includes("/open-documents")) return json([])
        if (url.endsWith("/api/receipts") && init?.method === "POST") {
          receiptPosts.push(url)
          return pendingReceipt
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney()

    await user.click(
      await screen.findByRole("button", { name: /Take customer payment/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(await screen.findByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))

    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("heading", { name: "Take customer payment" })
    ).toBeInTheDocument()

    resolveReceipt?.(
      json({
        id: "cr-pending",
        doc_type: "customer_receipt",
        status: "posted",
        doc_number: "CR-PENDING",
        period_id: "per1",
        party_id: "cust1",
        originating_document_id: null,
        linked_document_id: null,
        currency: "QAR",
        memo: "",
        offset_amount: null,
        posted_at: "2026-01-01T00:00:00Z",
        journal_id: null,
        tax_status: "not_configured",
        tax_applied: false,
        lines: [],
        journal_lines: [],
        settlements: [],
      })
    )

    expect(await screen.findByText("Saved CR-PENDING")).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Close" })).toBeEnabled()
    )
    expect(
      screen.queryByRole("button", { name: "Save payment" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Start another" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(
      screen.getByRole("button", { name: /Take customer payment/ })
    ).toHaveFocus()
  })

  it("exposes only the selected cash workflow to assistive technology", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/cash-sessions")) {
          return json([
            {
              id: "cash1",
              status: "open",
              opened_by_user_id: "u1",
              opened_at: "2026-01-01T08:00:00Z",
              closed_at: null,
              opening_cash: "100.00",
              closing_cash: null,
              expected_cash: "100.00",
              variance_amount: null,
              notes: null,
            },
          ])
        }
        if (url.endsWith("/api/parties")) return json([])
        return json([])
      })
    )

    renderMoney("cash-movement")
    expect(
      await screen.findByRole("heading", { name: "Cash in or out" })
    ).toBeInTheDocument()
    expect(screen.queryAllByRole("tab")).toHaveLength(0)
    expect(
      screen.queryByRole("heading", { name: "Close till" })
    ).not.toBeInTheDocument()
  })

  it("shows pending counts and source-backed clearing in daily reconciliation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/cash-sessions")) {
          return json([
            {
              id: "cash1",
              status: "open",
              opened_by_user_id: "u1",
              opened_at: "2026-01-01T08:00:00Z",
              closed_at: null,
              opening_cash: "100.00",
              counted_cash: null,
              expected_cash: null,
              variance_amount: null,
              notes: "",
            },
          ])
        }
        if (url.endsWith("/api/cash-sessions/cash1/reconciliation")) {
          return json({
            session_id: "cash1",
            session_status: "open",
            opened_by_user_id: "u1",
            opening_cash: "100.00",
            cash_movements_in: "20.00",
            cash_movements_out: "5.00",
            cash_settlements_in: "50.00",
            cash_settlements_out: "25.00",
            expected_cash: "140.00",
            counted_cash: { status: "pending", amount: null },
            variance: { status: "pending", amount: null },
            card_collected: { status: "available", amount: "25.00" },
            card_settled: { status: "available", amount: "10.00" },
            card_outstanding: { status: "available", amount: "15.00" },
            card_scope: "shop_all_posted_history",
            sources: [],
            card_sources: [],
            correction_policy: "Investigate source documents first.",
          })
        }
        return json([])
      })
    )

    renderMoney("cash-shift")
    expect(
      await screen.findByRole("heading", { name: "Daily cash check" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Should be in the till").parentElement
    ).toHaveTextContent("140.00")
    expect(screen.getByText("Cash put in").parentElement).toHaveTextContent(
      "20.00"
    )
    expect(screen.getByText("Cash taken out").parentElement).toHaveTextContent(
      "5.00"
    )
    expect(screen.getByText("Cash received").parentElement).toHaveTextContent(
      "50.00"
    )
    expect(screen.getByText("Cash paid out").parentElement).toHaveTextContent(
      "25.00"
    )
    // An open till has no saved count yet; the close step shows the live one.
    expect(screen.queryByText("Pending")).not.toBeInTheDocument()
    expect(screen.queryByText(/Variance/)).not.toBeInTheDocument()
    expect(
      screen.getByText("Waiting for the bank").parentElement
    ).toHaveTextContent("15.00")
    expect(screen.getByText(/separate from this till/)).toBeInTheDocument()
    expect(
      screen.queryByText(/does not close the accounting period/)
    ).not.toBeInTheDocument()
  })

  it("shows current due amounts and switches to the protected supplier queue", async () => {
    const requestedUrls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        requestedUrls.push(url)
        if (url.includes("/api/due-queue?entry_kind=receivable")) {
          return json([
            {
              document_id: "sale1",
              doc_number: "SI-1",
              doc_type: "sale",
              party_id: "customer1",
              party_name: "Aisha",
              entry_kind: "receivable",
              posted_at: "2026-01-01T08:00:00Z",
              due_on: "2026-01-31",
              due_status: "overdue",
              payment_terms_days_snapshot: 30,
              payment_terms_snapshot_source: "captured_at_posting",
              original_amount: "100.00",
              open_amount: "60.00",
            },
          ])
        }
        if (url.includes("/api/due-queue?entry_kind=payable")) return json([])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney("due-queue")

    expect(await screen.findByText("SI-1")).toBeInTheDocument()
    expect(screen.getByText("Aisha")).toBeInTheDocument()
    expect(screen.getByText("SI-1").closest("tr")).toHaveTextContent("60.00")
    await user.click(screen.getByRole("button", { name: "Supplier due" }))
    await waitFor(() =>
      expect(
        requestedUrls.some((url) => url.includes("entry_kind=payable"))
      ).toBe(true)
    )
    expect(
      screen.getByRole("button", { name: "Supplier due" })
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("lets books users rename an expense category without changing posted history", async () => {
    const category = {
      id: "cat-utilities",
      name: "Utilities",
      account_id: utilitiesAccount.id,
      account_code: utilitiesAccount.code,
      account_name: utilitiesAccount.name,
      is_active: true,
    }
    let updateBody: Record<string, unknown> | undefined
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/accounts")) return json([utilitiesAccount])
        if (url.includes("/api/expense-categories?include_inactive=true")) {
          return json([category])
        }
        if (url.endsWith(`/api/expense-categories/${category.id}`)) {
          if (typeof init?.body !== "string") {
            throw new Error("expected serialized category body")
          }
          updateBody = JSON.parse(init.body) as Record<string, unknown>
          return json({ ...category, name: updateBody.name })
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney("expense-categories")

    expect(await screen.findByText("Utilities")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Edit" }))
    const name = screen.getByRole("textbox", { name: "Name" })
    await user.clear(name)
    await user.type(name, "Shop utilities")
    await user.click(screen.getByRole("button", { name: "Save category" }))

    await waitFor(() =>
      expect(updateBody).toEqual({
        name: "Shop utilities",
        account_id: utilitiesAccount.id,
      })
    )
    expect(
      screen.getByText(/Saved expenses stay unchanged/)
    ).toBeInTheDocument()
  })

  it("retries expense with the same key then rotates after success", async () => {
    const keys: string[] = []
    let expensePosts = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/accounts"))
          return json([expenseAccount, utilitiesAccount])
        if (url.endsWith("/api/expenses") && init?.method === "POST") {
          expensePosts += 1
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as { idempotency_key: string; account_id: string | null }
          keys.push(body.idempotency_key)
          if (expensePosts === 1) {
            return json(
              { error: { code: "internal", message: "write failed" } },
              500
            )
          }
          return json({
            id: `ex-${expensePosts}`,
            doc_type: "expense",
            status: "posted",
            doc_number: `EX-${expensePosts}`,
            period_id: null,
            party_id: null,
            originating_document_id: null,
            linked_document_id: null,
            currency: "QAR",
            memo: "",
            offset_amount: null,
            posted_at: "2026-01-01T00:00:00Z",
            journal_id: null,
            tax_status: "not_configured",
            tax_applied: false,
            lines: [],
            journal_lines: [],
            settlements: [],
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Record expense/ })
    )
    expect(await screen.findByLabelText("Expense account")).toBeInTheDocument()
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Amount"), "100")
    await user.click(screen.getByLabelText("Expense account"))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const post = screen.getByRole("button", { name: "Save expense" })
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(1))
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(2))
    expect(await screen.findByText("Expense saved")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save expense" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Start another" }))
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Amount"), "100")
    await user.click(screen.getByLabelText("Expense account"))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Save expense" }))
    await waitFor(() => expect(keys).toHaveLength(3))
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).not.toBe(keys[0])
  })

  it("locks an uncertain expense and retries its exact command after a later rejection", async () => {
    let expensePosts = 0
    const keys: string[] = []
    const bodies: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/accounts"))
          return json([expenseAccount, utilitiesAccount])
        if (url.endsWith("/api/expenses") && init?.method === "POST") {
          expensePosts += 1
          if (typeof init.body !== "string")
            throw new Error("Missing expense body")
          bodies.push(init.body)
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as { idempotency_key: string; account_id: string | null }
          keys.push(body.idempotency_key)
          if (expensePosts === 1) {
            return json(
              { error: { code: "internal", message: "write failed" } },
              500
            )
          }
          if (expensePosts === 2)
            return json(
              {
                error: { code: "validation_failed", message: "Retry rejected" },
              },
              400
            )
          return json({
            id: `ex-${expensePosts}`,
            doc_type: "expense",
            status: "posted",
            doc_number: `EX-${expensePosts}`,
            period_id: null,
            party_id: null,
            originating_document_id: null,
            linked_document_id: null,
            currency: "QAR",
            memo: "",
            offset_amount: null,
            posted_at: "2026-01-01T00:00:00Z",
            journal_id: null,
            tax_status: "not_configured",
            tax_applied: false,
            lines: [],
            journal_lines: [],
            settlements: [],
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Record expense/ })
    )
    expect(await screen.findByLabelText("Expense account")).toBeInTheDocument()
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Amount"), "100")
    await user.click(screen.getByLabelText("Expense account"))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Save expense" }))
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(hasRetainedPosting()).toBe(true)
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
    await user.click(retry)
    await waitFor(() => expect(keys).toHaveLength(2))
    await waitFor(() => expect(retry).toBeEnabled())
    expect(hasRetainedPosting()).toBe(true)
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    await user.click(retry)
    expect(await screen.findByText("Expense saved")).toBeInTheDocument()
    expect(bodies).toHaveLength(3)
    expect(bodies[1]).toBe(bodies[0])
    expect(bodies[2]).toBe(bodies[0])
    expect(hasRetainedPosting()).toBe(false)
  })

  it("selects a unique-purpose expense account beside seeded opex", async () => {
    const posted: { account_id: string | null }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/accounts"))
          return json([expenseAccount, utilitiesAccount])
        if (url.endsWith("/api/expenses") && init?.method === "POST") {
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as { account_id: string | null }
          posted.push(body)
          return json({
            id: "ex-util",
            doc_type: "expense",
            status: "posted",
            doc_number: "EX-1",
            period_id: null,
            party_id: null,
            originating_document_id: null,
            linked_document_id: null,
            currency: "QAR",
            memo: "",
            offset_amount: null,
            posted_at: "2026-01-01T00:00:00Z",
            journal_id: null,
            tax_status: "not_configured",
            tax_applied: false,
            lines: [],
            journal_lines: [],
            settlements: [],
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Record expense/ })
    )
    await user.click(await screen.findByLabelText("Expense account"))
    await user.click(
      await screen.findByRole("option", { name: /6110 Utilities/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Amount"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Save expense" }))
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].account_id).toBe("acc-util")
  })

  it("picks party-scoped outstanding docs and clears on party change", async () => {
    const posted: {
      party_id: string
      allocations: { document_id: string; amount: string }[]
      idempotency_key: string
    }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
            {
              id: "cust2",
              display_name: "Other Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/accounts")) return json([expenseAccount])
        if (url.includes("/api/parties/cust1/open-documents")) {
          return json([
            {
              document_id: "sale-1",
              doc_number: "SI-1",
              doc_type: "sale",
              entry_kind: "receivable",
              open_amount: "550.00",
            },
          ])
        }
        if (url.includes("/api/parties/cust2/open-documents")) return json([])
        if (url.endsWith("/api/receipts") && init?.method === "POST") {
          posted.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          if (posted.length === 1) {
            return json(
              { error: { code: "internal", message: "write failed" } },
              500
            )
          }
          return json({
            id: "cr-1",
            doc_type: "customer_receipt",
            status: "posted",
            doc_number: "CR-1",
            period_id: null,
            party_id: "cust1",
            originating_document_id: null,
            linked_document_id: null,
            currency: "QAR",
            memo: "",
            offset_amount: null,
            posted_at: "2026-01-01T00:00:00Z",
            journal_id: null,
            tax_status: "not_configured",
            tax_applied: false,
            lines: [],
            journal_lines: [],
            settlements: [],
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderMoney()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    await user.click(
      await screen.findByRole("button", { name: /Take customer payment/ })
    )
    const party = await screen.findByLabelText(/^(Customer|Supplier)$/)
    await user.click(party)
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    expect(party).toHaveTextContent("QA Customer")
    expect(party).not.toHaveTextContent("cust1")
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const outstanding = await screen.findByLabelText(
      "Unpaid invoice or purchase"
    )
    await user.click(outstanding)
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550.00/ })
    )
    expect(outstanding).toHaveTextContent("SI-1 · still owed 550.00")
    expect(outstanding).not.toHaveTextContent("sale-1")
    expect(screen.getByLabelText("Amount to apply")).toHaveValue("550.00")
    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await user.clear(screen.getByLabelText("Amount to apply"))
    await user.type(screen.getByLabelText("Amount to apply"), "600")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(posted).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(
      await screen.findByRole("option", { name: "Other Customer" })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      screen.getByLabelText("Unpaid invoice or purchase")
    ).not.toHaveTextContent("SI-1")
    expect(screen.getByLabelText("Amount to apply")).toHaveValue("")
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550.00/ })
    )
    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const post = screen.getByRole("button", { name: "Save payment" })
    await user.click(post)
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0]).toMatchObject({
      party_id: "cust1",
      allocations: [{ document_id: "sale-1", amount: "550.00" }],
    })
    await user.click(post)
    await waitFor(() => expect(posted).toHaveLength(2))
    expect(posted[1].idempotency_key).toBe(posted[0].idempotency_key)
    expect(
      await screen.findByRole("link", { name: "View saved record" })
    ).toHaveAttribute("href", "/documents/cr-1")
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: businessQueryKey(["documents"]),
    })
  })
})

describe("MoneyWorkspace hosted receipt lifetime", () => {
  it("abandons a discarded receipt draft and starts deposits clean", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ])
        }
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.includes("/open-documents")) return json([])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Take customer payment/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Take customer payment" })
    ).toBeInTheDocument()
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "100")

    // Explicit Discard abandons the hosted draft with the sheet.
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.getByRole("alertdialog")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Discard" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )

    await user.click(
      await screen.findByRole("button", { name: /Take customer payment/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Choose customer" })
    ).toBeInTheDocument()
    expect(
      screen.getByLabelText(/^(Customer|Supplier)$/)
    ).not.toHaveTextContent("QA Customer")
    expect(screen.queryByLabelText("Cash QAR")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )

    // Another customer action never inherits the abandoned draft.
    await user.click(
      await screen.findByRole("button", { name: /Take customer deposit/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Take customer deposit" })
    ).toBeInTheDocument()
    expect(
      screen.getByLabelText(/^(Customer|Supplier)$/)
    ).not.toHaveTextContent("QA Customer")
  })
})

describe("retained card settlement", () => {
  it("keeps the exact card command and navigation lock after uncertainty and rejection", async () => {
    const bodies: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/card-settlements") && init?.method === "POST") {
          if (typeof init.body !== "string")
            throw new Error("Missing settlement body")
          bodies.push(init.body)
          if (bodies.length === 1) throw new TypeError("Response lost")
          if (bodies.length === 2)
            return json(
              {
                error: { code: "validation_failed", message: "Retry rejected" },
              },
              400
            )
          return json({
            document: {
              id: "card-1",
              doc_number: "CS-1",
              lines: [],
              journal_lines: [],
              settlements: [],
            },
          })
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney("card-settlement")
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Card total"), "100")
    await user.type(screen.getByLabelText("Amount in bank"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Save card payout" }))
    const retry = await screen.findByRole("button", {
      name: "Try again",
    })
    expect(hasRetainedPosting()).toBe(true)
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    await user.click(retry)
    await waitFor(() => expect(bodies).toHaveLength(2))
    await waitFor(() => expect(retry).toBeEnabled())
    expect(hasRetainedPosting()).toBe(true)
    await user.click(retry)
    expect(await screen.findByText("Card payout saved")).toBeInTheDocument()
    expect(bodies).toHaveLength(3)
    expect(bodies[1]).toBe(bodies[0])
    expect(bodies[2]).toBe(bodies[0])
    expect(hasRetainedPosting()).toBe(false)
  })
})
