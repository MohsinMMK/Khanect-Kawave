import { hasRetainedPosting } from "@/components/command-palette/retained-posting-guard"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { sessionRuntime } from "@/lib/session-runtime"
import { cleanup, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  expenseAccount,
  json,
  renderMoney,
  restoreViewport,
  utilitiesAccount,
} from "./money-workspace-test-support"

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

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    children,
    to,
    params,
  }: {
    children: ReactNode
    to: string
    params?: Record<string, string>
  }) => (
    <a href={to.replace("$documentId", params?.documentId ?? "")}>{children}</a>
  ),
}))

const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({ toast: toasts }))

afterEach(() => {
  vi.unstubAllGlobals()
  restoreViewport()
  sessionRuntime.adopt(null, true)
  toasts.success.mockReset()
  toasts.warning.mockReset()
  toasts.error.mockReset()
})

type User = ReturnType<typeof userEvent.setup>

const january = {
  id: "per1",
  name: "January",
  starts_on: "2026-01-01",
  ends_on: "2026-01-31",
}

const customers = [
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
]

function postedDocument(id: string, docNumber: string, docType: string) {
  return {
    id,
    doc_type: docType,
    status: "posted",
    doc_number: docNumber,
    period_id: "per1",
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
  }
}

/** Common reads every task sheet makes; `post` answers the task's own write. */
function stubMoneyFetch(
  post: (url: string, init: RequestInit) => Promise<Response> | undefined
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const answer = post(url, init)
        if (answer) return answer
      }
      if (url.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-01-15"))
      if (url.endsWith("/api/parties")) return json(customers)
      if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
        return json([january])
      if (url.endsWith("/api/cash-sessions")) return json([])
      if (url.endsWith("/api/accounts"))
        return json([expenseAccount, utilitiesAccount])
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
      if (url.includes("/open-documents")) return json([])
      return json([])
    })
  )
}

/** The single open period holding today is picked without asking. */
async function periodSettled() {
  await screen.findByRole("dialog")
  await waitFor(() =>
    expect(
      screen.queryByRole("combobox", { name: "Accounting period" })
    ).not.toBeInTheDocument()
  )
}

async function chooseCustomer(user: User, name = "QA Customer") {
  await user.click(await screen.findByRole("combobox", { name: "Customer" }))
  await user.click(await screen.findByRole("option", { name }))
}

async function fillExpense(user: User, account: RegExp) {
  await periodSettled()
  await user.type(screen.getByLabelText("Amount"), "100")
  await user.click(screen.getByLabelText("Expense account"))
  await user.click(await screen.findByRole("option", { name: account }))
  await user.type(screen.getByLabelText("Cash QAR"), "100")
}

describe("MoneyWorkspace", () => {
  it("protects an edited mobile drawer, starts clean after discard and never leaks the draft", async () => {
    vi.stubGlobal("innerWidth", 390)
    stubMoneyFetch(() => undefined)
    const onTaskClosed = vi.fn()
    const user = userEvent.setup()
    const { rerenderMoney, unmount } = renderMoney("customer-payment", {
      open: true,
      onTaskClosed,
    })
    expect(
      await screen.findByRole("dialog", { name: "Take customer payment" })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Continue" })
    ).not.toBeInTheDocument()
    await chooseCustomer(user)
    await periodSettled()
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.getByRole("alertdialog")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("100")
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.click(screen.getByRole("button", { name: "Discard" }))
    expect(onTaskClosed).toHaveBeenCalledTimes(1)

    // The page closes the sheet; reopening the same task starts clean.
    rerenderMoney({ open: false, onTaskClosed })
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    rerenderMoney({ open: true, onTaskClosed })
    expect(
      await screen.findByRole("combobox", { name: "Customer" })
    ).not.toHaveTextContent("QA Customer")
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("")
    unmount()

    // Another customer task never inherits the abandoned draft.
    renderMoney("customer-deposit")
    expect(
      await screen.findByRole("dialog", { name: "Take customer deposit" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Customer" })
    ).not.toHaveTextContent("QA Customer")
  })

  it("blocks closing while a receipt is posting and closes to the saved payment", async () => {
    let resolveReceipt: ((response: Response) => void) | undefined
    const pendingReceipt = new Promise<Response>((resolve) => {
      resolveReceipt = resolve
    })
    const receiptPosts: string[] = []
    stubMoneyFetch((url) => {
      if (!url.endsWith("/api/receipts")) return undefined
      receiptPosts.push(url)
      return pendingReceipt
    })
    const onSaved = vi.fn()
    const user = userEvent.setup()
    renderMoney("customer-payment", { onSaved })

    await chooseCustomer(user)
    await periodSettled()
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    expect(
      screen.queryByRole("button", { name: "Close" })
    ).not.toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("dialog", { name: "Take customer payment" })
    ).toBeInTheDocument()

    resolveReceipt?.(
      json(postedDocument("cr-pending", "CR-PENDING", "customer_receipt"))
    )

    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith({
        kind: "payment",
        id: "cr-pending",
      })
    )
    expect(toasts.success).toHaveBeenCalledWith("Payment saved.")
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
  })

  it("exposes only the selected cash workflow to assistive technology and keeps legacy task deep links working", async () => {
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
      await screen.findByRole("heading", { name: "Bank deposit or withdrawal" })
    ).toBeInTheDocument()
    expect(screen.queryAllByRole("tab")).toHaveLength(0)
    expect(
      screen.queryByRole("heading", { name: "Close till" })
    ).not.toBeInTheDocument()
    // The till only moves cash to or from the bank; expenses go elsewhere.
    expect(
      await screen.findByRole("group", { name: "Cash" })
    ).toHaveAccessibleDescription(
      "Only for cash going to or from the bank, not expenses."
    )
    // Record expense keeps what was typed for the move.
    const moveUser = userEvent.setup()
    await moveUser.type(screen.getByRole("textbox", { name: "Amount" }), "25")
    await moveUser.type(
      screen.getByRole("textbox", { name: "Note" }),
      "Shop supplies"
    )
    await moveUser.click(screen.getByRole("button", { name: "Record expense" }))
    expect(
      await screen.findByRole("heading", { name: "Record expense" })
    ).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("25")
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue(
      "Shop supplies"
    )

    // Legacy task deep links keep working.
    cleanup()
    stubMoneyFetch(() => undefined)

    renderMoney("payment")
    expect(
      await screen.findByRole("dialog", { name: "Pay supplier" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Supplier" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Save payment" })
    ).toBeInTheDocument()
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
            tips_paid_out: "0.00",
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

    const user = userEvent.setup()
    renderMoney("cash-shift")
    await user.click(
      await screen.findByRole("button", { name: "Till summary" })
    )
    expect(
      await screen.findByRole("heading", { name: "Daily cash check" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Should be in the till").parentElement
    ).toHaveTextContent("140.00")
    expect(
      screen.getByText("Brought from the bank").parentElement
    ).toHaveTextContent("20.00")
    expect(
      screen.getByText("Taken to the bank").parentElement
    ).toHaveTextContent("5.00")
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
    expect(screen.getByText("Shop-wide card totals")).toBeInTheDocument()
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

    // The due queue is a database table; a row opens its document.
    const document = await screen.findByRole("button", {
      name: "Open SI-1, Aisha",
    })
    const row = document.closest('[role="row"]')
    expect(row).toHaveTextContent("SI-1")
    expect(row).toHaveTextContent("60.00")
    expect(screen.getByText("1 document due")).toBeInTheDocument()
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

  it("lets books users rename an expense category in its open field", async () => {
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

    // A saved category is open fields: type the new name and press Enter.
    const saved = await screen.findByRole("group", { name: "Utilities" })
    const name = within(saved).getByRole("textbox", { name: "Category" })
    await user.clear(name)
    await user.type(name, "Shop utilities{Enter}")

    await waitFor(() =>
      expect(updateBody).toEqual({
        name: "Shop utilities",
        account_id: utilitiesAccount.id,
      })
    )
    expect(toasts.success).toHaveBeenCalledWith("Category saved.")
    expect(
      within(saved).getByRole("combobox", { name: "Expense account" })
    ).toHaveTextContent(`${utilitiesAccount.code} ${utilitiesAccount.name}`)
  })

  it("confirms before deactivating an expense category and shows a rejection in the sheet", async () => {
    const category = {
      id: "cat-utilities",
      name: "Utilities",
      account_id: utilitiesAccount.id,
      account_code: utilitiesAccount.code,
      account_name: utilitiesAccount.name,
      is_active: true,
    }
    const updates: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        if (input.endsWith("/api/cash-sessions")) return json([])
        if (input.endsWith("/api/accounts")) return json([utilitiesAccount])
        if (input.includes("/api/expense-categories?include_inactive=true"))
          return json([category])
        if (input.endsWith(`/api/expense-categories/${category.id}`)) {
          if (typeof init?.body !== "string") {
            throw new Error("expected serialized category body")
          }
          updates.push(JSON.parse(init.body) as Record<string, unknown>)
          return json(
            { error: { code: "validation", message: "Category is in use." } },
            400
          )
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney("expense-categories")

    await screen.findByRole("group", { name: "Utilities" })
    await user.click(
      screen.getByRole("button", { name: "Actions for Utilities" })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Deactivate Utilities" })
    )
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("Deactivate Utilities?")
    expect(updates).toHaveLength(0)
    await user.click(within(dialog).getByRole("button", { name: "Deactivate" }))

    await waitFor(() => expect(updates).toHaveLength(1))
    expect(updates[0]).toMatchObject({ is_active: false })
    const alert = await screen.findByText("Not saved")
    expect(alert.closest("[role='alert']")).toHaveTextContent(
      "Category is in use."
    )
    expect(toasts.error).not.toHaveBeenCalled()
  })

  it("locks an uncertain expense, retries its exact command after a rejection and rotates after success", async () => {
    const bodies: string[] = []
    stubMoneyFetch((url, init) => {
      if (!url.endsWith("/api/expenses")) return undefined
      if (typeof init.body !== "string") throw new Error("Missing expense body")
      bodies.push(init.body)
      if (bodies.length === 1)
        return Promise.resolve(
          json({ error: { code: "internal", message: "write failed" } }, 500)
        )
      if (bodies.length === 2)
        return Promise.resolve(
          json(
            { error: { code: "validation_failed", message: "Retry rejected" } },
            400
          )
        )
      return Promise.resolve(
        json(
          postedDocument(
            `ex-${bodies.length}`,
            `EX-${bodies.length}`,
            "expense"
          )
        )
      )
    })
    // Opening the saved expense must not be held by the leave guard.
    const heldWhenSaved: boolean[] = []
    const onSaved = vi.fn(() => {
      heldWhenSaved.push(hasRetainedPosting())
    })
    const user = userEvent.setup()
    // The page keeps the sheet open, so the same task saves twice.
    renderMoney("expense", { open: true, onSaved })
    // A unique-purpose account is offered beside the seeded opex account.
    await fillExpense(user, /6110 Utilities/)
    expect(
      screen.getByText("Paid QAR 100.00 of QAR 100.00")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save expense" }))
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(
      screen.getByText("We couldn’t confirm the expense was saved")
    ).toBeInTheDocument()
    expect(hasRetainedPosting()).toBe(true)
    expect(screen.getByLabelText("Amount")).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Close" })
    ).not.toBeInTheDocument()
    await user.click(retry)
    await waitFor(() => expect(bodies).toHaveLength(2))
    await waitFor(() => expect(retry).toBeEnabled())
    expect(hasRetainedPosting()).toBe(true)
    expect(screen.getByLabelText("Amount")).toBeDisabled()
    await user.click(retry)
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith({ kind: "expense", id: "ex-3" })
    )
    expect(heldWhenSaved).toEqual([false])
    expect(toasts.success).toHaveBeenCalledWith("Expense saved.")
    expect(bodies[1]).toBe(bodies[0])
    expect(bodies[2]).toBe(bodies[0])
    expect((JSON.parse(bodies[0]) as { account_id: string }).account_id).toBe(
      "acc-util"
    )
    expect(hasRetainedPosting()).toBe(false)
    expect(screen.getByLabelText("Amount")).toHaveValue("")

    await fillExpense(user, /6100 Operating expense/)
    await user.type(screen.getByLabelText("Note"), " Shop rent ")
    await user.click(screen.getByRole("button", { name: "Save expense" }))
    await waitFor(() => expect(bodies).toHaveLength(4))
    const key = (body: string) =>
      (JSON.parse(body) as { idempotency_key: string }).idempotency_key
    expect(key(bodies[3])).not.toBe(key(bodies[0]))
    // A typed Note is sent trimmed; a blank one is left out.
    expect(JSON.parse(bodies[0])).not.toHaveProperty("memo")
    expect(JSON.parse(bodies[3])).toMatchObject({ memo: "Shop rent" })
  })
})

describe("retained card settlement", () => {
  it("keeps the exact card command and navigation lock after uncertainty and rejection", async () => {
    const bodies: string[] = []
    stubMoneyFetch((url, init) => {
      if (!url.endsWith("/api/card-settlements")) return undefined
      if (typeof init.body !== "string")
        throw new Error("Missing settlement body")
      bodies.push(init.body)
      if (bodies.length === 1)
        return Promise.reject(new TypeError("Response lost"))
      if (bodies.length === 2)
        return Promise.resolve(
          json(
            { error: { code: "validation_failed", message: "Retry rejected" } },
            400
          )
        )
      return Promise.resolve(
        json({
          document: {
            id: "card-1",
            doc_number: "CS-1",
            lines: [],
            journal_lines: [],
            settlements: [],
          },
        })
      )
    })
    const onTaskClosed = vi.fn()
    const user = userEvent.setup()
    renderMoney("card-settlement", { onTaskClosed })
    await periodSettled()
    await user.type(screen.getByLabelText("Card total"), "100")
    await user.type(screen.getByLabelText("Amount in bank"), "100")
    expect(screen.getByText("QAR 100.00 to the bank")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save card payout" }))
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(hasRetainedPosting()).toBe(true)
    expect(screen.getByLabelText("Card total")).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Close" })
    ).not.toBeInTheDocument()
    await user.click(retry)
    await waitFor(() => expect(bodies).toHaveLength(2))
    await waitFor(() => expect(retry).toBeEnabled())
    expect(hasRetainedPosting()).toBe(true)
    await user.click(retry)
    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith("Card payout saved.")
    )
    expect(onTaskClosed).toHaveBeenCalledTimes(1)
    expect(bodies).toHaveLength(3)
    expect(bodies[1]).toBe(bodies[0])
    expect(bodies[2]).toBe(bodies[0])
    expect(hasRetainedPosting()).toBe(false)
  })
})
