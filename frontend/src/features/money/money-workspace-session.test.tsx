import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import { BusinessScopeChangedError } from "@/lib/business-scope"
import { QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { MoneyWorkspace } from "./money-workspace"
import type { MoneyFormPayload } from "./money-form"
import { SidebarProvider } from "@/components/ui/sidebar"
import {
  installViewport,
  json,
  resizeViewport,
  restoreViewport,
} from "./money-workspace-test-support"
import {
  getObservedMoneySubmit,
  observedMoneySubmit,
  observedPaymentDraft,
  resetObservedMoneySubmit,
} from "./money-workspace-test-observers"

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

describe("MoneyWorkspace session generation retirement", () => {
  const sessionOwnerA = {
    id: "u1",
    username: "books",
    role: "owner" as const,
    current_business: { business_id: "biz-a", display_name: "Biz A" },
  }
  const sessionOwnerB = {
    ...sessionOwnerA,
    current_business: { business_id: "biz-b", display_name: "Biz B" },
  }

  function renderBoundaryMoney() {
    let current!: QueryClient
    const view = render(
      <SessionWorkspaceBoundary>
        {(client) => {
          current = client
          return (
            <SidebarProvider>
              <MoneyWorkspace />
            </SidebarProvider>
          )
        }}
      </SessionWorkspaceBoundary>
    )
    return { ...view, generationClient: () => current }
  }

  function deferredResponse() {
    let resolve!: (value: Response) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<Response>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  function stubBoundaryReceipts(
    fetchMock: { calls: number },
    receiptPosts: MoneyFormPayload[],
    receiptGates: ReturnType<typeof deferredResponse>[],
    prerequisitesUnavailable: () => boolean = () => false
  ) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        fetchMock.calls += 1
        if (
          prerequisitesUnavailable() &&
          init?.method === "GET" &&
          (input.endsWith("/api/parties") ||
            input.endsWith("/api/periods/open") ||
            input.includes("/open-documents"))
        )
          return json([])
        if (input.endsWith("/api/transaction-date"))
          return json({
            ...foundationDateReadiness("2026-01-15"),
            can_post_historical: true,
            historical_posting_enabled: true,
          })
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
            {
              id: "sess2",
              status: "open",
              opening_cash: "250.00",
              opened_at: "2026-01-15T09:00:00Z",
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
          const gate = deferredResponse()
          receiptGates.push(gate)
          return gate.promise
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
  }

  function postedReceipt(id: string, docNumber: string, partyId: string) {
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

  async function openReceiptEntry(user: ReturnType<typeof userEvent.setup>) {
    await user.click(
      await screen.findByRole("button", { name: /Take customer payment/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Choose customer" })
    ).toBeInTheDocument()
  }

  async function fillPeriodParty(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
  }

  async function fillHistoricalToReview(
    user: ReturnType<typeof userEvent.setup>,
    { date, reason, till }: { date: string; reason: string; till: RegExp }
  ) {
    await openReceiptEntry(user)
    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: date },
    })
    await user.type(
      await screen.findByLabelText("Reason for earlier date"),
      reason
    )
    await fillPeriodParty(user)
    await user.type(screen.getByLabelText("Bank transfer QAR"), "550")
    await user.click(screen.getByLabelText("Till"))
    await user.click(await screen.findByRole("option", { name: till }))
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("QAR 550.00 to SI-1")).toBeInTheDocument()
    expect(screen.getByText(date)).toBeInTheDocument()
  }

  async function fillMixedToReview(
    user: ReturnType<typeof userEvent.setup>,
    { till }: { till: RegExp }
  ) {
    await openReceiptEntry(user)
    await fillPeriodParty(user)
    await user.type(screen.getByLabelText("Cash QAR"), "200")
    await user.click(screen.getByLabelText("Till"))
    await user.click(await screen.findByRole("option", { name: till }))
    await user.type(screen.getByLabelText("Card terminal QAR"), "100")
    await user.type(screen.getByLabelText("Terminal reference"), "T-9")
    await user.type(screen.getByLabelText("Bank transfer QAR"), "250")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("QAR 550.00 to SI-1")).toBeInTheDocument()
  }

  async function expectFreshEntry(user: ReturnType<typeof userEvent.setup>) {
    await openReceiptEntry(user)
    await waitFor(() =>
      expect(screen.getByLabelText("Date")).toHaveValue("2026-01-15")
    )
    expect(
      screen.queryByLabelText("Reason for earlier date")
    ).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
        "January"
      )
    )
    expect(
      screen.getByLabelText(/^(Customer|Supplier)$/)
    ).not.toHaveTextContent("QA Customer")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(observedPaymentDraft).toEqual({
      settlement: {
        cash: "",
        card: "",
        terminal_reference: "",
        bank: "",
        on_account: "",
        cash_session_id: "",
      },
      allocationDocumentId: "",
      allocationAmount: "",
    })
    await fillPeriodParty(user)
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("")
    expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("")
    expect(screen.getByLabelText("Bank transfer QAR")).toHaveValue("")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("")
    expect(screen.getByLabelText("Till")).toHaveTextContent("Open till")
    expect(
      screen.getByLabelText("Unpaid invoice or purchase")
    ).toHaveTextContent("Invoice or purchase")
    expect(screen.getByLabelText("Amount to apply")).toHaveValue("")
  }

  function expectCacheFreeOf(clients: QueryClient[], fragment: string) {
    for (const client of clients) {
      expect(
        client
          .getQueryCache()
          .getAll()
          .filter((query) => JSON.stringify(query.queryKey).includes(fragment))
      ).toHaveLength(0)
    }
  }

  it("keeps B pending while a stale business-A success retires", async () => {
    const fetchMock = { calls: 0 }
    const receiptPosts: MoneyFormPayload[] = []
    const receiptGates: ReturnType<typeof deferredResponse>[] = []
    stubBoundaryReceipts(fetchMock, receiptPosts, receiptGates)
    const successToast = vi.spyOn(toast, "success")
    const errorToast = vi.spyOn(toast, "error")
    resetObservedMoneySubmit()
    act(() => sessionRuntime.adopt(sessionOwnerA, true))
    const user = userEvent.setup()
    const { generationClient } = renderBoundaryMoney()
    const clientA = generationClient()
    await fillHistoricalToReview(user, {
      date: "2026-01-10",
      reason: "A late record",
      till: /Open · QAR 100\.00/,
    })
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    const keyA = receiptPosts[0].idempotency_key
    expect(keyA).toMatch(/^mo-/)
    expect(observedMoneySubmit).not.toBeNull()
    const retainedASubmit = getObservedMoneySubmit()

    act(() => sessionRuntime.adopt(sessionOwnerB, true))
    const clientB = generationClient()
    expect(clientB).not.toBe(clientA)
    expect(
      screen.getByRole("region", { name: "Money actions" })
    ).toBeInTheDocument()

    await expectFreshEntry(user)
    await user.type(screen.getByLabelText("Cash QAR"), "200")
    await user.click(screen.getByLabelText("Till"))
    await user.click(
      await screen.findByRole("option", { name: /Open · QAR 250\.00/ })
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
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await waitFor(() => expect(receiptPosts).toHaveLength(2))
    const postsBeforeSettle = receiptPosts.length
    const fetchCallsBeforeSettle = fetchMock.calls

    // The retained ACTUAL Money dispatch callback from retired generation A
    // is rejected by its business-action fence without reaching fetch.
    expect(retainedASubmit).not.toBeNull()
    expect(() => retainedASubmit({ ...receiptPosts[0] })).toThrow(
      BusinessScopeChangedError
    )
    expect(receiptPosts).toHaveLength(postsBeforeSettle)
    expect(fetchMock.calls).toBe(fetchCallsBeforeSettle)

    await act(async () => {
      receiptGates[0].resolve(json(postedReceipt("cr-a", "CR-A", "cust1")))
    })
    // B stays locked on its own pending post; A settles nothing into B:
    // no terminal, no error, no toast, no repost, no cache insertion.
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.queryByText("Saved CR-A")).not.toBeInTheDocument()
    expect(screen.queryByText("write failed")).not.toBeInTheDocument()
    expect(successToast).not.toHaveBeenCalled()
    expect(errorToast).not.toHaveBeenCalled()
    expect(receiptPosts).toHaveLength(postsBeforeSettle)
    expectCacheFreeOf([clientA, clientB], "cr-a")

    await act(async () => {
      receiptGates[1].resolve(json(postedReceipt("cr-b", "CR-B", "cust1")))
    })
    expect(await screen.findByText("Saved CR-B")).toBeInTheDocument()
    const keyB = receiptPosts[1].idempotency_key
    expect(keyB).toMatch(/^mo-/)
    expect(keyB).not.toBe(keyA)
    expect(receiptPosts[1]).toEqual({
      period_id: "per1",
      party_id: "cust1",
      settlements: [
        { method: "cash", amount: "200.00", cash_session_id: "sess2" },
        {
          method: "card_terminal",
          amount: "100.00",
          terminal_reference: "T-9",
        },
        { method: "bank_transfer", amount: "250.00" },
      ],
      allocations: [{ document_id: "sale-1", amount: "550.00" }],
      idempotency_key: keyB,
    })
    expect(successToast).toHaveBeenCalledTimes(1)
    expect(successToast).toHaveBeenCalledWith("Saved CR-B")
    successToast.mockRestore()
    errorToast.mockRestore()
  })

  it("keeps B pending while a stale business-A rejection retires", async () => {
    const fetchMock = { calls: 0 }
    const receiptPosts: MoneyFormPayload[] = []
    const receiptGates: ReturnType<typeof deferredResponse>[] = []
    stubBoundaryReceipts(fetchMock, receiptPosts, receiptGates)
    const successToast = vi.spyOn(toast, "success")
    const errorToast = vi.spyOn(toast, "error")
    resetObservedMoneySubmit()
    act(() => sessionRuntime.adopt(sessionOwnerA, true))
    const user = userEvent.setup()
    const { generationClient } = renderBoundaryMoney()
    const clientA = generationClient()
    await fillMixedToReview(user, { till: /Open · QAR 100\.00/ })
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    expect(observedMoneySubmit).not.toBeNull()
    const retainedASubmit = getObservedMoneySubmit()

    act(() => sessionRuntime.adopt(sessionOwnerB, true))
    const clientB = generationClient()
    expect(clientB).not.toBe(clientA)
    await expectFreshEntry(user)
    await user.click(screen.getByRole("button", { name: "Back" }))
    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: "2026-01-12" },
    })
    await user.type(
      await screen.findByLabelText("Reason for earlier date"),
      "B late record"
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Bank transfer QAR"), "550")
    await user.click(screen.getByLabelText("Till"))
    await user.click(
      await screen.findByRole("option", { name: /Open · QAR 250\.00/ })
    )
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("QAR 550.00 to SI-1")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await waitFor(() => expect(receiptPosts).toHaveLength(2))

    const fetchCallsBeforeStaleSubmit = fetchMock.calls
    expect(() => retainedASubmit({ ...receiptPosts[0] })).toThrow(
      BusinessScopeChangedError
    )
    expect(receiptPosts).toHaveLength(2)
    expect(fetchMock.calls).toBe(fetchCallsBeforeStaleSubmit)

    await act(async () => {
      receiptGates[0].reject(new Error("write failed"))
    })
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    expect(screen.queryByText("write failed")).not.toBeInTheDocument()
    expect(screen.queryByText("Saved CR-A")).not.toBeInTheDocument()
    expect(successToast).not.toHaveBeenCalled()
    expect(errorToast).not.toHaveBeenCalled()
    expect(receiptPosts).toHaveLength(2)
    expectCacheFreeOf([clientA, clientB], "cr-a")

    await act(async () => {
      receiptGates[1].resolve(json(postedReceipt("cr-b", "CR-B", "cust1")))
    })
    expect(await screen.findByText("Saved CR-B")).toBeInTheDocument()
    const keyB2 = receiptPosts[1].idempotency_key
    expect(keyB2).toMatch(/^mo-/)
    expect(keyB2).not.toBe(receiptPosts[0].idempotency_key)
    expect(receiptPosts[1]).toEqual({
      period_id: "per1",
      party_id: "cust1",
      settlements: [{ method: "bank_transfer", amount: "550.00" }],
      allocations: [{ document_id: "sale-1", amount: "550.00" }],
      transaction_date: "2026-01-12",
      backdate_reason: "B late record",
      idempotency_key: keyB2,
    })
    expect(successToast).toHaveBeenCalledTimes(1)
    expect(successToast).toHaveBeenCalledWith("Saved CR-B")
    successToast.mockRestore()
    errorToast.mockRestore()
  })

  it("task-local outcome recovery guards hosted abandonment, duplicate retries, resize and success/new key", async () => {
    const fetchMock = { calls: 0 }
    const receiptPosts: MoneyFormPayload[] = []
    const gates: ReturnType<typeof deferredResponse>[] = []
    let missingPrerequisites = false
    stubBoundaryReceipts(
      fetchMock,
      receiptPosts,
      gates,
      () => missingPrerequisites
    )
    act(() => sessionRuntime.adopt(sessionOwnerA, true))
    // Opened on a phone: the task keeps its drawer through every resize.
    installViewport(390)
    const user = userEvent.setup()
    const { generationClient } = renderBoundaryMoney()
    await fillHistoricalToReview(user, {
      date: "2026-01-10",
      reason: "Exact historical bank record",
      till: /Open · QAR 100\.00/,
    })
    function expectOriginalReviewFacts() {
      const review = within(
        screen.getByRole("region", { name: "Check before saving" })
      )
      expect(review.getByText("QA Customer")).toBeVisible()
      expect(review.getByText("QAR 550.00 to SI-1")).toBeVisible()
      expect(review.getByText("2026-01-10")).toBeVisible()
      expect(review.getByText("January 2026-01-01")).toBeVisible()
      expect(review.getByText("Exact historical bank record")).toBeVisible()
      expect(review.getByText("Payment").parentElement).toHaveTextContent(
        "550.00"
      )
      expect(
        review.queryByText("No customer or supplier")
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText(
          /reselect the document|Back to the transaction date details/i
        )
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole("heading", { name: "Review payment" })
      ).toBeVisible()
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    }
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    expectOriginalReviewFacts()
    gates[0].reject(new Error("connection lost"))
    await screen.findByText("We couldn’t confirm the payment was saved")
    const original = receiptPosts[0]
    missingPrerequisites = true
    const partiesKey = businessQueryKey(["parties"])
    const partyUpdates =
      generationClient().getQueryState(partiesKey)?.dataUpdateCount ?? 0
    await act(async () => {
      await generationClient().invalidateQueries()
    })
    expect(generationClient().getQueryState(partiesKey)?.fetchStatus).toBe(
      "idle"
    )
    expect(
      generationClient().getQueryState(partiesKey)?.dataUpdateCount
    ).toBeGreaterThan(partyUpdates)
    expect(generationClient().getQueryData(partiesKey)).toEqual([])
    expect(
      generationClient().getQueryData(businessQueryKey(["periods", "open"]))
    ).toEqual([])
    expect(
      generationClient().getQueryData(
        businessQueryKey(["parties", "cust1", "open-documents", "receivable"])
      )
    ).toEqual([])
    expectOriginalReviewFacts()
    expect(original).toEqual({
      period_id: "per1",
      party_id: "cust1",
      settlements: [{ method: "bank_transfer", amount: "550.00" }],
      allocations: [{ document_id: "sale-1", amount: "550.00" }],
      transaction_date: "2026-01-10",
      backdate_reason: "Exact historical bank record",
      idempotency_key: expect.stringMatching(/^mo-/),
    })
    for (const width of [1440, 390]) {
      await resizeViewport(width)
      expect(
        screen.getByRole("heading", { name: "Review payment" })
      ).toBeInTheDocument()
      expect(
        screen.getByText("We couldn’t confirm the payment was saved")
      ).toBeInTheDocument()
      expectOriginalReviewFacts()
      expect(
        screen.queryByRole("button", { name: /Saving/ })
      ).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
      await user.click(screen.getByRole("button", { name: "Close" }))
      await user.keyboard("{Escape}")
      // Outside press uses actual installed sheet/drawer backdrop.
      const backdrop = document.querySelector<HTMLElement>(
        '[data-slot="sheet-overlay"], [data-slot="drawer-overlay"]'
      )
      expect(backdrop).not.toBeNull()
      fireEvent.pointerDown(backdrop!)
      fireEvent.pointerUp(backdrop!)
      fireEvent.click(backdrop!)
      expect(
        document.querySelector('[data-slot="sheet-content"]')
      ).not.toBeInTheDocument()
      {
        const handle = document.querySelector<HTMLElement>(
          '[data-slot="drawer-swipe-handle"]'
        )!
        expect(handle).not.toBeNull()
        fireEvent.touchStart(handle, {
          touches: [
            { identifier: 1, clientX: 180, clientY: 100, target: handle },
          ],
        })
        fireEvent.touchMove(handle, {
          touches: [
            { identifier: 1, clientX: 180, clientY: 700, target: handle },
          ],
        })
        fireEvent.touchEnd(handle, {
          touches: [],
          changedTouches: [
            { identifier: 1, clientX: 180, clientY: 700, target: handle },
          ],
        })
      }
      expect(
        screen.getByRole("dialog", { name: "Take customer payment" })
      ).toBeInTheDocument()
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Discard" })
      ).not.toBeInTheDocument()
      // Directory behind modal is inert: observe actual disabled replacement
      // control only. No click through aria-hidden UI or navigation bypass.
      const replacement = document.getElementById(
        "money-action-customer-deposit"
      )
      expect(replacement).not.toBeNull()
      expect(replacement).toBeDisabled()
      expect(
        screen.queryByRole("dialog", { name: "Take customer deposit" })
      ).not.toBeInTheDocument()
      expect(receiptPosts).toHaveLength(1)
    }
    expect(observedPaymentDraft).toEqual({
      settlement: {
        cash: "",
        card: "",
        terminal_reference: "",
        bank: "550",
        on_account: "",
        cash_session_id: "sess1",
      },
      allocationDocumentId: "sale-1",
      allocationAmount: "550.00",
    })
    // Both clicks in same event turn: ref lock, not disabled-render timing.
    const retry = screen.getByRole("button", { name: "Save payment" })
    act(() => {
      fireEvent.click(retry)
      fireEvent.click(retry)
    })
    await waitFor(() => expect(receiptPosts).toHaveLength(2))
    expect(receiptPosts[1]).toEqual(original)
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled()
    expectOriginalReviewFacts()
    await resizeViewport(390)
    expectOriginalReviewFacts()
    missingPrerequisites = false
    // Restore actual party choices through GET in this still-open host.
    // Success invalidates party detail, not the parties directory query.
    await act(async () => {
      await generationClient().invalidateQueries({
        queryKey: partiesKey,
        exact: true,
      })
    })
    expect(generationClient().getQueryState(partiesKey)?.fetchStatus).toBe(
      "idle"
    )
    expect(
      generationClient()
        .getQueryData<{ id: string }[]>(partiesKey)
        ?.some((party) => party.id === "cust1")
    ).toBe(true)
    expectOriginalReviewFacts()
    gates[1].resolve(json(postedReceipt("cr-exact", "CR-EXACT", "cust1")))
    await screen.findByText("Saved CR-EXACT")
    expect(
      screen.getByRole("link", { name: "View saved record" })
    ).toHaveAttribute("href", "/documents/cr-exact")
    expect(
      generationClient().getQueryData(
        businessQueryKey(["documents", "one", "cr-exact"])
      )
    ).toBeDefined()
    const sameDialog = screen.getByRole("dialog", {
      name: "Take customer payment",
    })
    await user.click(screen.getByRole("button", { name: "Start another" }))
    expect(screen.getByLabelText("Date")).toHaveValue("2026-01-15")
    expect(
      screen.getByLabelText(/^(Customer|Supplier)$/)
    ).not.toHaveTextContent("QA Customer")
    // No Close/reopen/resize: next command must use successful rotation in
    // this same open host, not a freshly mounted task's initial key.
    await fillPeriodParty(user)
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
    expect(screen.getByRole("dialog", { name: "Take customer payment" })).toBe(
      sameDialog
    )
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(3))
    expect(receiptPosts[2].idempotency_key).not.toBe(original.idempotency_key)
    expect(receiptPosts[2]).toEqual({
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
      idempotency_key: receiptPosts[2].idempotency_key,
    })
    gates[2].resolve(json(postedReceipt("cr-new", "CR-NEW", "cust1")))
    await screen.findByText("Saved CR-NEW")
  })

  it.each([
    {
      name: "non-JSON",
      response: () => new Response("gateway rejection", { status: 400 }),
    },
    { name: "empty", response: () => new Response("", { status: 403 }) },
    {
      name: "unrecognized-code",
      response: () =>
        json(
          {
            error: {
              code: "unexpected_gateway",
              message: "Unrecognized response",
            },
          },
          400
        ),
    },
  ])(
    "task-local outcome recovery retains $name 4xx with hosted edit/close guards and exact retry",
    async ({ response }) => {
      const fetchMock = { calls: 0 }
      const receiptPosts: MoneyFormPayload[] = []
      const gates: ReturnType<typeof deferredResponse>[] = []
      stubBoundaryReceipts(fetchMock, receiptPosts, gates)
      act(() => sessionRuntime.adopt(sessionOwnerA, true))
      const user = userEvent.setup()
      renderBoundaryMoney()
      await fillMixedToReview(user, { till: /Open · QAR 100\.00/ })
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await waitFor(() => expect(receiptPosts).toHaveLength(1))
      gates[0].resolve(response())
      await screen.findByText("We couldn’t confirm the payment was saved")
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
      expect(
        screen.queryByRole("button", { name: /Saving/ })
      ).not.toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: "Back" }))
      await user.click(screen.getByRole("button", { name: "Close" }))
      await user.keyboard("{Escape}")
      expect(
        screen.getByRole("dialog", { name: "Take customer payment" })
      ).toBeInTheDocument()
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      expect(
        screen.queryByLabelText("Card terminal QAR")
      ).not.toBeInTheDocument()
      expect(receiptPosts).toHaveLength(1)
      expect(receiptPosts[0]).toEqual({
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
        idempotency_key: expect.stringMatching(/^mo-/),
      })
      expect(screen.getByRole("button", { name: "Save payment" })).toBeEnabled()
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await waitFor(() => expect(receiptPosts).toHaveLength(2))
      expect(receiptPosts[1]).toEqual(receiptPosts[0])
      gates[1].resolve(
        json(postedReceipt("cr-recovered", "CR-RECOVERED", "cust1"))
      )
      await screen.findByText("Saved CR-RECOVERED")
      expect(receiptPosts).toHaveLength(2)
    }
  )

  it("task-local outcome recovery retires unknown command and late retry completion on business change", async () => {
    const fetchMock = { calls: 0 }
    const receiptPosts: MoneyFormPayload[] = []
    const gates: ReturnType<typeof deferredResponse>[] = []
    stubBoundaryReceipts(fetchMock, receiptPosts, gates)
    resetObservedMoneySubmit()
    act(() => sessionRuntime.adopt(sessionOwnerA, true))
    const user = userEvent.setup()
    const { generationClient } = renderBoundaryMoney()
    const clientA = generationClient()
    await fillMixedToReview(user, { till: /Open · QAR 100\.00/ })
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    gates[0].reject(new Error("connection lost"))
    await screen.findByText("We couldn’t confirm the payment was saved")
    const retired = getObservedMoneySubmit()
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(2))
    expect(receiptPosts[1]).toEqual(receiptPosts[0])
    act(() => sessionRuntime.adopt(sessionOwnerB, true))
    const clientB = generationClient()
    const callsBefore = fetchMock.calls
    expect(() => retired(receiptPosts[0])).toThrow(BusinessScopeChangedError)
    expect(fetchMock.calls).toBe(callsBefore)
    expect(
      screen.queryByText("We couldn’t confirm the payment was saved")
    ).not.toBeInTheDocument()
    await expectFreshEntry(user)
    await act(async () => {
      gates[1].resolve(json(postedReceipt("cr-retired", "CR-RETIRED", "cust1")))
    })
    expect(screen.queryByText("Saved CR-RETIRED")).not.toBeInTheDocument()
    expectCacheFreeOf([clientA, clientB], "cr-retired")
    expect(receiptPosts).toHaveLength(2)
    act(() => sessionRuntime.beginCheck())
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(
      screen.queryByText("We couldn’t confirm the payment was saved")
    ).not.toBeInTheDocument()
  })

  it("clears a pending task on an active session-clear transition", async () => {
    const fetchMock = { calls: 0 }
    const receiptPosts: MoneyFormPayload[] = []
    const receiptGates: ReturnType<typeof deferredResponse>[] = []
    stubBoundaryReceipts(fetchMock, receiptPosts, receiptGates)
    act(() => sessionRuntime.adopt(sessionOwnerA, true))
    const user = userEvent.setup()
    const { generationClient } = renderBoundaryMoney()
    const clientA = generationClient()
    await fillHistoricalToReview(user, {
      date: "2026-01-10",
      reason: "A late record",
      till: /Open · QAR 100\.00/,
    })
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await waitFor(() => expect(receiptPosts).toHaveLength(1))

    act(() => sessionRuntime.beginCheck())
    const clientAfterClear = generationClient()
    expect(clientAfterClear).not.toBe(clientA)
    expect(
      screen.getByRole("region", { name: "Money actions" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Saving/ })
    ).not.toBeInTheDocument()

    await act(async () => {
      receiptGates[0].resolve(json(postedReceipt("cr-a", "CR-A", "cust1")))
    })
    expect(screen.queryByText("Saved CR-A")).not.toBeInTheDocument()
    expect(screen.queryByText("write failed")).not.toBeInTheDocument()
    expect(receiptPosts).toHaveLength(1)
    expectCacheFreeOf([clientA, clientAfterClear], "cr-a")
  })
})
