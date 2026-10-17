import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { sessionRuntime } from "@/lib/session-runtime"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  deferred,
  expenseAccount,
  installViewport,
  json,
  renderMoney,
  resizeViewport,
  restoreViewport,
  utilitiesAccount,
} from "./money-workspace-test-support"
import { observedPaymentDraft } from "./money-workspace-test-observers"

vi.mock("@/components/step-flow", async (importOriginal) => {
  const { observeStepFlow } = await import("./money-workspace-test-observers")
  return observeStepFlow(
    await importOriginal<typeof import("@/components/step-flow")>()
  )
})

vi.mock("./money-form", async (importOriginal) => {
  const { observeMoneyForm } = await import("./money-workspace-test-observers")
  return observeMoneyForm(await importOriginal<typeof import("./money-form")>())
})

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

describe("MoneyWorkspace responsive task lifetime", () => {
  const historicReadiness = {
    ...foundationDateReadiness("2026-01-15"),
    can_post_historical: true,
    historical_posting_enabled: true,
  }

  function receiptDoc(id: string, docNumber: string, partyId: string) {
    return {
      id,
      doc_type: "customer_receipt",
      status: "posted",
      doc_number: docNumber,
      period_id: "per1",
      party_id: partyId,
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

  it("round-trips a receipt task at entry, payment, review and pending", async () => {
    const receiptPosts: {
      idempotency_key: string
      period_id: string
      party_id: string
      settlements: {
        method: string
        amount: string
        cash_session_id?: string | null
        terminal_reference?: string | null
      }[]
      allocations: { document_id: string; amount: string }[]
    }[] = []
    const receiptGates: ReturnType<typeof deferred<Response>>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(historicReadiness)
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
        if (url.endsWith("/api/cash-sessions"))
          return json([
            {
              id: "sess1",
              status: "open",
              opening_cash: "100.00",
              opened_at: "2026-01-15T08:00:00Z",
            },
          ])
        if (url.includes("/open-documents"))
          return json([
            {
              document_id: "sale-1",
              doc_number: "SI-1",
              doc_type: "sale",
              entry_kind: "receivable",
              open_amount: "550.00",
            },
          ])
        if (url.endsWith("/api/receipts") && init?.method === "POST") {
          receiptPosts.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          const gate = deferred<Response>()
          receiptGates.push(gate)
          return gate.promise
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    installViewport(1440)
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Take customer payment/ })
    )
    expect(
      screen.getByRole("dialog", { name: "Take customer payment" })
    ).toBeInTheDocument()

    fireEvent.change(await screen.findByLabelText("Date"), {
      target: { value: "2026-01-10" },
    })
    await user.type(
      await screen.findByLabelText("Reason for earlier date"),
      "Late counter record"
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))

    async function expectEntryRetained() {
      expect(
        screen.getByRole("dialog", { name: "Take customer payment" })
      ).toBeInTheDocument()
      expect(screen.getByLabelText("Date")).toHaveValue("2026-01-10")
      expect(screen.getByLabelText("Reason for earlier date")).toHaveValue(
        "Late counter record"
      )
      expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
        "January"
      )
      expect(screen.getByLabelText(/^(Customer|Supplier)$/)).toHaveTextContent(
        "QA Customer"
      )
    }
    await resizeViewport(390)
    await expectEntryRetained()
    await resizeViewport(1440)
    await expectEntryRetained()

    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Bank transfer QAR"), "550")
    await user.click(screen.getByLabelText("Till"))
    await user.click(
      await screen.findByRole("option", { name: /Open · QAR 100\.00/ })
    )
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    async function expectPaymentRetained() {
      expect(screen.getByLabelText("Bank transfer QAR")).toHaveValue("550")
      expect(screen.getByLabelText("Till")).toHaveTextContent(
        /Open · QAR 100\.00/
      )
      expect(
        screen.getByLabelText("Unpaid invoice or purchase")
      ).toHaveTextContent("SI-1 · still owed 550.00")
      expect(screen.getByLabelText("Amount to apply")).toHaveValue("550.00")
    }
    await resizeViewport(390)
    await expectPaymentRetained()
    await resizeViewport(1440)
    await expectPaymentRetained()

    await user.click(screen.getByRole("button", { name: "Continue" }))
    async function expectReviewRetained() {
      expect(
        await screen.findByRole("heading", { name: "Review payment" })
      ).toBeInTheDocument()
      expect(screen.getByText("2026-01-10")).toBeInTheDocument()
      expect(screen.getByText("QAR 550.00 to SI-1")).toBeInTheDocument()
    }
    await expectReviewRetained()
    await resizeViewport(390)
    await expectReviewRetained()
    await resizeViewport(1440)
    await expectReviewRetained()

    await user.click(screen.getByRole("button", { name: "Save payment" }))
    async function expectPendingLocked() {
      const pendingButton = await screen.findByRole("button", {
        name: /Saving/,
      })
      expect(pendingButton).toBeDisabled()
      await user.click(screen.getByRole("button", { name: "Close" }))
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      expect(
        screen.getByRole("dialog", { name: "Take customer payment" })
      ).toBeInTheDocument()
      await user.click(pendingButton)
      expect(receiptPosts).toHaveLength(1)
    }
    await expectPendingLocked()
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    const firstKey = receiptPosts[0].idempotency_key
    expect(firstKey).toMatch(/^mo-/)
    await resizeViewport(390)
    await expectPendingLocked()
    await resizeViewport(1440)
    await expectPendingLocked()

    receiptGates[0].resolve(json(receiptDoc("cr-1", "CR-1", "cust1")))
    expect(await screen.findByText("Saved CR-1")).toBeInTheDocument()
    expect(
      await screen.findByRole("link", { name: "View saved record" })
    ).toHaveAttribute("href", "/documents/cr-1")
    expect(receiptPosts).toHaveLength(1)
    expect(receiptPosts[0]).toEqual({
      period_id: "per1",
      party_id: "cust1",
      settlements: [{ method: "bank_transfer", amount: "550.00" }],
      allocations: [{ document_id: "sale-1", amount: "550.00" }],
      transaction_date: "2026-01-10",
      backdate_reason: "Late counter record",
      idempotency_key: firstKey,
    })
    await resizeViewport(390)
    expect(await screen.findByText("Saved CR-1")).toBeInTheDocument()
    await resizeViewport(1440)
    expect(await screen.findByText("Saved CR-1")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Start another" }))
    expect(
      await screen.findByRole("heading", { name: "Choose customer" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Date")).toHaveValue("2026-01-15")
    expect(
      screen.queryByLabelText("Reason for earlier date")
    ).not.toBeInTheDocument()
    expect(
      screen.getByLabelText(/^(Customer|Supplier)$/)
    ).not.toHaveTextContent("QA Customer")
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "200")
    await user.click(screen.getByLabelText("Till"))
    await user.click(
      await screen.findByRole("option", { name: /Open · QAR 100\.00/ })
    )
    await user.type(screen.getByLabelText("Card terminal QAR"), "100")
    await user.type(screen.getByLabelText("Terminal reference"), "T-9")
    await user.type(screen.getByLabelText("Bank transfer QAR"), "250")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("QAR 550.00 to SI-1")).toBeInTheDocument()
    await resizeViewport(390)
    expect(await screen.findByText("QAR 550.00 to SI-1")).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Review payment" })
    ).toBeInTheDocument()
    await resizeViewport(1440)
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(2))
    const secondKey = receiptPosts[1].idempotency_key
    expect(secondKey).toMatch(/^mo-/)
    expect(secondKey).not.toBe(firstKey)
    expect(receiptPosts[1]).toEqual({
      period_id: "per1",
      party_id: "cust1",
      settlements: [
        { method: "cash", amount: "200.00", cash_session_id: "sess1" },
        {
          method: "card_terminal",
          amount: "100.00",
          terminal_reference: "T-9",
        },
        { method: "bank_transfer", amount: "250.00" },
      ],
      allocations: [{ document_id: "sale-1", amount: "550.00" }],
      idempotency_key: secondKey,
    })
    receiptGates[1].resolve(json(receiptDoc("cr-2", "CR-2", "cust1")))
    expect(await screen.findByText("Saved CR-2")).toBeInTheDocument()
  })

  it("rejects a resized receipt late and retries the identical command", async () => {
    const receiptPosts: {
      idempotency_key: string
      period_id: string
      party_id: string
      settlements: {
        method: string
        amount: string
        cash_session_id?: string | null
        terminal_reference?: string | null
      }[]
      allocations: { document_id: string; amount: string }[]
    }[] = []
    const receiptGates: ReturnType<typeof deferred<Response>>[] = []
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
        if (url.includes("/open-documents"))
          return json([
            {
              document_id: "sale-1",
              doc_number: "SI-1",
              doc_type: "sale",
              entry_kind: "receivable",
              open_amount: "550.00",
            },
          ])
        if (url.endsWith("/api/receipts") && init?.method === "POST") {
          receiptPosts.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          const gate = deferred<Response>()
          receiptGates.push(gate)
          return gate.promise
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    installViewport(1440)
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Take customer payment/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("QAR 550.00 to SI-1")).toBeInTheDocument()

    await resizeViewport(390)
    expect(
      screen.getByRole("dialog", { name: "Take customer payment" })
    ).toBeInTheDocument()
    expect(await screen.findByText("QAR 550.00 to SI-1")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    await resizeViewport(1440)
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()

    receiptGates[0].reject(new Error("write failed"))
    // The real HTTP layer normalizes transport errors, not raw fetch messages.
    expect(
      await screen.findByText(
        "Service unavailable. Check connection and retry."
      )
    ).toBeInTheDocument()
    expect(
      await screen.findByText("We couldn’t confirm the payment was saved")
    ).toBeVisible()
    // Transport failure does not authorize editing. Retain owner values and
    // visible frozen review while local Back/Close stay locked across resizes.
    function expectOriginalRecoveryFacts() {
      const review = within(
        screen.getByRole("region", { name: "Check before saving" })
      )
      expect(
        screen.getByRole("heading", { name: "Review payment" })
      ).toBeVisible()
      expect(
        screen.getByRole("dialog", { name: "Take customer payment" })
      ).toBeVisible()
      expect(
        screen.getByText("We couldn’t confirm the payment was saved")
      ).toBeVisible()
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
      expect(review.getByText("QA Customer")).toBeVisible()
      expect(review.getByText("January 2026-01-01")).toBeVisible()
      expect(review.getByText("Today (Qatar time)")).toBeVisible()
      expect(review.getByText("QAR 550.00 to SI-1")).toBeVisible()
      expect(review.getByText("Payment").parentElement).toBeVisible()
      expect(review.getByText("Payment").parentElement).toHaveTextContent(
        "550.00"
      )
      // Existing transparent observer reads committed public child props;
      // inactive entry panels remain unmounted, never used for interaction.
      expect(observedPaymentDraft).toEqual({
        settlement: {
          cash: "550",
          card: "",
          terminal_reference: "",
          bank: "",
          on_account: "",
          cash_session_id: "",
        },
        allocationDocumentId: "sale-1",
        allocationAmount: "550.00",
      })
    }
    expect(receiptPosts[0]).toEqual({
      period_id: "per1",
      party_id: "cust1",
      settlements: [
        { method: "cash", amount: "550.00", cash_session_id: null },
      ],
      allocations: [{ document_id: "sale-1", amount: "550.00" }],
      idempotency_key: expect.stringMatching(/^mo-/),
    })
    expectOriginalRecoveryFacts()
    expect(screen.getByRole("button", { name: "Save payment" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByRole("button", { name: "Close" }))
    expectOriginalRecoveryFacts()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Cash QAR")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Amount to apply")).not.toBeInTheDocument()
    for (const width of [390, 1440]) {
      await resizeViewport(width)
      expectOriginalRecoveryFacts()
      expect(screen.getByRole("button", { name: "Save payment" })).toBeEnabled()
      expect(receiptPosts).toHaveLength(1)
    }

    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    expectOriginalRecoveryFacts()
    await waitFor(() => expect(receiptPosts).toHaveLength(2))
    expect(receiptPosts[1]).toEqual(receiptPosts[0])
    expect(receiptPosts[1].idempotency_key).toMatch(/^mo-/)
    receiptGates[1].resolve(json(receiptDoc("cr-1", "CR-1", "cust1")))
    expect(await screen.findByText("Saved CR-1")).toBeInTheDocument()
    expect(
      screen.queryByText("We couldn’t confirm the payment was saved")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save payment" })
    ).not.toBeInTheDocument()
    expect(receiptPosts).toHaveLength(2)
  })

  it("keeps a supplier payment task across both resize directions", async () => {
    const paymentPosts: { idempotency_key: string }[] = []
    const paymentGates: ReturnType<typeof deferred<Response>>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "sup1",
              display_name: "QA Supplier",
              is_customer: false,
              is_supplier: true,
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
        if (url.includes("/open-documents"))
          return json([
            {
              document_id: "bill-1",
              doc_number: "BILL-1",
              doc_type: "bill",
              entry_kind: "payable",
              open_amount: "300.00",
            },
          ])
        if (url.endsWith("/api/payments") && init?.method === "POST") {
          paymentPosts.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          const gate = deferred<Response>()
          paymentGates.push(gate)
          return gate.promise
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    installViewport(1440)
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Pay supplier/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText("Supplier"))
    await user.click(await screen.findByRole("option", { name: "QA Supplier" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "300")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /BILL-1 · still owed 300\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "Review payment" })
    ).toBeInTheDocument()
    expect(screen.getByText("QAR 300.00 to BILL-1")).toBeInTheDocument()

    await resizeViewport(390)
    expect(
      screen.getByRole("dialog", { name: "Pay supplier" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Review payment" })
    ).toBeInTheDocument()
    expect(screen.getByText("QAR 300.00 to BILL-1")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await waitFor(() => expect(paymentPosts).toHaveLength(1))
    expect(paymentPosts[0].idempotency_key).toMatch(/^mo-/)
    await resizeViewport(1440)
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(paymentPosts).toHaveLength(1)

    paymentGates[0].resolve(
      json({
        ...receiptDoc("sp-1", "SP-1", "sup1"),
        doc_type: "supplier_payment",
      })
    )
    expect(await screen.findByText("Saved SP-1")).toBeInTheDocument()
    expect(paymentPosts).toHaveLength(1)
  })

  it("keeps an expense controlled step across both resize directions", async () => {
    const expensePosts: { idempotency_key: string }[] = []
    const expenseGates: ReturnType<typeof deferred<Response>>[] = []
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
          expensePosts.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          const gate = deferred<Response>()
          expenseGates.push(gate)
          return gate.promise
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    installViewport(1440)
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Record expense/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Amount"), "100")
    await user.click(screen.getByLabelText("Expense account"))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "100")
    await resizeViewport(390)
    expect(
      screen.getByRole("dialog", { name: "Record expense" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Expense payment" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("100")

    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "Review expense" })
    ).toBeInTheDocument()
    await resizeViewport(1440)
    expect(
      screen.getByRole("dialog", { name: "Record expense" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Review expense" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Save expense" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await waitFor(() => expect(expensePosts).toHaveLength(1))
    expect(expensePosts[0].idempotency_key).toMatch(/^ex-/)
    expenseGates[0].resolve(
      json({ ...receiptDoc("ex-1", "EX-1", "cust1"), doc_type: "expense" })
    )
    expect(await screen.findByText("Expense saved")).toBeInTheDocument()
    expect(expensePosts).toHaveLength(1)
  })

  it("keeps a card settlement controlled step and values across resize", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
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
        return json([])
      })
    )
    installViewport(390)
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Record card payout/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Card total"), "100")
    await user.clear(screen.getByLabelText("Fees"))
    await user.type(screen.getByLabelText("Fees"), "2.50")
    await user.type(screen.getByLabelText("Amount in bank"), "97.50")
    await user.type(screen.getByLabelText("Terminal reference"), "T-1")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "Review card payout" })
    ).toBeInTheDocument()
    await resizeViewport(1440)
    expect(
      screen.getByRole("dialog", { name: "Record card payout" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Review card payout" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Card total")).toHaveValue("100")
    expect(screen.getByLabelText("Fees")).toHaveValue("2.50")
    expect(screen.getByLabelText("Amount in bank")).toHaveValue("97.50")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("T-1")
    await resizeViewport(390)
    expect(screen.getByLabelText("Card total")).toHaveValue("100")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("T-1")
  })
})
