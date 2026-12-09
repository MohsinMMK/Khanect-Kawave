import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import { BusinessScopeChangedError } from "@/lib/business-scope"
import { QueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"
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
  resetObservedPaymentDraft,
} from "./money-workspace-test-observers"

vi.mock("@/components/settlement-fields", async (importOriginal) => {
  const { observeSettlementFields } =
    await import("./money-workspace-test-observers")
  return observeSettlementFields(
    await importOriginal<typeof import("@/components/settlement-fields")>()
  )
})

vi.mock("@/components/app-select", async (importOriginal) => {
  const { observeAppSelect } = await import("./money-workspace-test-observers")
  return observeAppSelect(
    await importOriginal<typeof import("@/components/app-select")>()
  )
})

vi.mock("./money-form", async (importOriginal) => {
  const { observeMoneyForm } = await import("./money-workspace-test-observers")
  return observeMoneyForm(await importOriginal<typeof import("./money-form")>())
})

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => ({
    id: "u1",
    username: "books",
    role: "accountant",
  }),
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
  resetObservedPaymentDraft()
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

  /** The page opens the receipt task; `open` keeps it open after a save. */
  function renderBoundaryMoney(open?: boolean) {
    let current!: QueryClient
    const view = render(
      <SessionWorkspaceBoundary>
        {(client) => {
          current = client
          return (
            <SidebarProvider>
              <MoneyWorkspace initialTab="customer-payment" open={open} />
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
          // Each shop has its own single open till.
          return json([
            sessionRuntime.getSnapshot().user?.current_business?.business_id ===
            "biz-b"
              ? {
                  id: "sess2",
                  status: "open",
                  opening_cash: "250.00",
                  opened_at: "2026-01-15T09:00:00Z",
                }
              : {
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

  async function openReceiptEntry() {
    expect(
      await screen.findByRole("dialog", { name: "Take customer payment" })
    ).toBeInTheDocument()
  }

  /** The period follows today's date: its row hides once it is chosen. */
  async function periodSettled() {
    await waitFor(() =>
      expect(
        screen.queryByRole("combobox", { name: "Accounting period" })
      ).not.toBeInTheDocument()
    )
  }

  async function chooseCustomer(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("combobox", { name: "Customer" }))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await periodSettled()
  }

  async function pickDate(
    user: ReturnType<typeof userEvent.setup>,
    iso: string
  ) {
    const trigger = screen.getByRole("button", { name: /^Date/ })
    await waitFor(() => expect(trigger).toBeEnabled())
    await user.click(trigger)
    const day = within(await screen.findByRole("grid"))
      .getAllByRole("button")
      .find((button) => button.dataset.day === iso)
    if (!day) throw new Error(`No calendar day ${iso}`)
    await user.click(day)
  }

  async function chooseTill(
    user: ReturnType<typeof userEvent.setup>,
    till: RegExp
  ) {
    await user.click(screen.getByLabelText("Till"))
    await user.click(await screen.findByRole("option", { name: till }))
  }

  async function chooseSale(user: ReturnType<typeof userEvent.setup>) {
    await user.click(
      screen.getByRole("combobox", { name: "Unpaid invoice or purchase" })
    )
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
  }

  async function fillHistorical(
    user: ReturnType<typeof userEvent.setup>,
    { date, reason, till }: { date: string; reason: string; till: RegExp }
  ) {
    await openReceiptEntry()
    await chooseCustomer(user)
    await pickDate(user, date)
    await user.type(
      await screen.findByLabelText("Reason for earlier date"),
      reason
    )
    await user.type(screen.getByLabelText("Bank transfer QAR"), "550")
    await chooseTill(user, till)
    await chooseSale(user)
    expect(
      await screen.findByText("QAR 550.00 · QAR 550.00 to SI-1")
    ).toBeInTheDocument()
  }

  async function fillMixedTender(
    user: ReturnType<typeof userEvent.setup>,
    till: RegExp
  ) {
    await user.type(screen.getByLabelText("Cash QAR"), "200")
    await chooseTill(user, till)
    await user.type(screen.getByLabelText("Card terminal QAR"), "100")
    await user.type(screen.getByLabelText("Terminal reference"), "T-9")
    await user.type(screen.getByLabelText("Bank transfer QAR"), "250")
    await chooseSale(user)
    expect(
      await screen.findByText("QAR 550.00 · QAR 550.00 to SI-1")
    ).toBeInTheDocument()
  }

  async function fillMixed(
    user: ReturnType<typeof userEvent.setup>,
    { till }: { till: RegExp }
  ) {
    await openReceiptEntry()
    await chooseCustomer(user)
    await fillMixedTender(user, till)
  }

  /**
   * A new business generation (always B here) opens the task with nothing
   * carried over; only B's own open till is filled in.
   */
  async function expectFreshEntry() {
    await openReceiptEntry()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Date/ })).toHaveTextContent(
        "Today"
      )
    )
    expect(
      screen.queryByLabelText("Reason for earlier date")
    ).not.toBeInTheDocument()
    await periodSettled()
    expect(
      screen.getByRole("combobox", { name: "Customer" })
    ).not.toHaveTextContent("QA Customer")
    await waitFor(() => expectEmptyDraft())
  }

  function expectEmptyDraft() {
    expect(observedPaymentDraft()).toEqual({
      settlement: {
        cash: "",
        card: "",
        terminal_reference: "",
        bank: "",
        on_account: "",
        cash_session_id: "sess2",
      },
      allocationDocumentId: "",
      allocationAmount: "",
    })
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("")
    expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("")
    expect(screen.getByLabelText("Bank transfer QAR")).toHaveValue("")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("")
    expect(screen.getByLabelText("Till")).toHaveTextContent(
      /Open · QAR 250\.00/
    )
    expect(
      screen.getByRole("combobox", { name: "Unpaid invoice or purchase" })
    ).not.toHaveTextContent("SI-1")
    expect(screen.getByLabelText("Amount to apply")).toHaveValue("")
  }

  /** Desktop hides Close while locked; the phone drawer disables it. */
  function expectCloseBlocked() {
    const closeButton = screen.queryByRole("button", { name: "Close" })
    if (closeButton) expect(closeButton).toBeDisabled()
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

  it.each(["success", "rejection"])(
    "keeps B pending while a stale business-A %s retires",
    async (settle) => {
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
      await fillHistorical(user, {
        date: "2026-01-10",
        reason: "A late record",
        till: /Open · QAR 100\.00/,
      })
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      expect(
        await screen.findByRole("button", { name: /Saving/ })
      ).toBeDisabled()
      await waitFor(() => expect(receiptPosts).toHaveLength(1))
      const keyA = receiptPosts[0].idempotency_key
      expect(keyA).toMatch(/^mo-/)
      expect(observedMoneySubmit).not.toBeNull()
      const retainedASubmit = getObservedMoneySubmit()

      act(() => sessionRuntime.adopt(sessionOwnerB, true))
      const clientB = generationClient()
      expect(clientB).not.toBe(clientA)

      await expectFreshEntry()
      await chooseCustomer(user)
      await fillMixedTender(user, /Open · QAR 250\.00/)
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      expect(
        await screen.findByRole("button", { name: /Saving/ })
      ).toBeDisabled()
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
        if (settle === "success")
          receiptGates[0].resolve(json(postedReceipt("cr-a", "CR-A", "cust1")))
        else receiptGates[0].reject(new Error("write failed"))
      })
      // B stays locked on its own pending post; A settles nothing into B:
      // no terminal, no error, no toast, no repost, no cache insertion.
      expect(
        await screen.findByRole("button", { name: /Saving/ })
      ).toBeDisabled()
      expectCloseBlocked()
      await user.keyboard("{Escape}")
      expect(
        screen.getByRole("dialog", { name: "Take customer payment" })
      ).toBeInTheDocument()
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      expect(screen.queryByText("write failed")).not.toBeInTheDocument()
      expect(successToast).not.toHaveBeenCalled()
      expect(errorToast).not.toHaveBeenCalled()
      expect(receiptPosts).toHaveLength(postsBeforeSettle)
      expectCacheFreeOf([clientA, clientB], "cr-a")

      await act(async () => {
        receiptGates[1].resolve(json(postedReceipt("cr-b", "CR-B", "cust1")))
      })
      await waitFor(() =>
        expect(successToast).toHaveBeenCalledWith("Payment saved.")
      )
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
      expect(
        generationClient().getQueryData(
          businessQueryKey(["documents", "one", "cr-b"])
        )
      ).toBeDefined()
      successToast.mockRestore()
      errorToast.mockRestore()
    }
  )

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
    // The page keeps the task open, so the next payment reuses this host.
    const { generationClient } = renderBoundaryMoney(true)
    await fillHistorical(user, {
      date: "2026-01-10",
      reason: "Exact historical bank record",
      till: /Open · QAR 100\.00/,
    })
    function expectOriginalFacts() {
      expect(
        screen.getByText("QAR 550.00 · QAR 550.00 to SI-1")
      ).toBeInTheDocument()
      expect(screen.getByLabelText("Reason for earlier date")).toHaveValue(
        "Exact historical bank record"
      )
      expect(screen.getByLabelText("Bank transfer QAR")).toHaveValue("550")
      expect(screen.getByLabelText("Amount to apply")).toHaveValue("550.00")
      expect(screen.getByLabelText("Amount to apply")).toBeDisabled()
      expectCloseBlocked()
    }
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    expectOriginalFacts()
    // Resized while pending, the task stays locked and its outcome lands late.
    await resizeViewport(1440)
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    expectOriginalFacts()
    await resizeViewport(390)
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
    expectOriginalFacts()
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
        screen.getByText("We couldn’t confirm the payment was saved")
      ).toBeInTheDocument()
      expectOriginalFacts()
      expect(
        screen.queryByRole("button", { name: /Saving/ })
      ).not.toBeInTheDocument()
      const closeButton = screen.queryByRole("button", { name: "Close" })
      if (closeButton) await user.click(closeButton)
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
      expect(receiptPosts).toHaveLength(1)
    }
    expect(observedPaymentDraft()).toEqual({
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
    expectOriginalFacts()
    await resizeViewport(390)
    expectOriginalFacts()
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
    expectOriginalFacts()
    const sameDialog = screen.getByRole("dialog", {
      name: "Take customer payment",
    })
    gates[1].resolve(json(postedReceipt("cr-exact", "CR-EXACT", "cust1")))
    await waitFor(() =>
      expect(
        generationClient().getQueryData(
          businessQueryKey(["documents", "one", "cr-exact"])
        )
      ).toBeDefined()
    )
    // The saved sheet starts clean in this same open host.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Date/ })).toHaveTextContent(
        "Today"
      )
    )
    expect(
      screen.getByRole("combobox", { name: "Customer" })
    ).not.toHaveTextContent("QA Customer")
    // No Close/reopen/resize: next command must use successful rotation in
    // this same open host, not a freshly mounted task's initial key.
    await chooseCustomer(user)
    await fillMixedTender(user, /Open · QAR 100\.00/)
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
    await waitFor(() =>
      expect(
        generationClient().getQueryData(
          businessQueryKey(["documents", "one", "cr-new"])
        )
      ).toBeDefined()
    )
  })

  it.each([
    {
      name: "non-JSON",
      response: () => new Response("gateway rejection", { status: 400 }),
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
      const { generationClient } = renderBoundaryMoney()
      await fillMixed(user, { till: /Open · QAR 100\.00/ })
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await waitFor(() => expect(receiptPosts).toHaveLength(1))
      gates[0].resolve(response())
      await screen.findByText("We couldn’t confirm the payment was saved")
      expectCloseBlocked()
      expect(
        screen.queryByRole("button", { name: /Saving/ })
      ).not.toBeInTheDocument()
      expect(screen.getByLabelText("Card terminal QAR")).toBeDisabled()
      await user.keyboard("{Escape}")
      expect(
        screen.getByRole("dialog", { name: "Take customer payment" })
      ).toBeInTheDocument()
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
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
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      )
      expect(
        generationClient().getQueryData(
          businessQueryKey(["documents", "one", "cr-recovered"])
        )
      ).toBeDefined()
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
    await fillMixed(user, { till: /Open · QAR 100\.00/ })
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
    await expectFreshEntry()
    await act(async () => {
      gates[1].resolve(json(postedReceipt("cr-retired", "CR-RETIRED", "cust1")))
    })
    expectCacheFreeOf([clientA, clientB], "cr-retired")
    expect(receiptPosts).toHaveLength(2)
    act(() => sessionRuntime.beginCheck())
    expect(
      screen.queryByText("We couldn’t confirm the payment was saved")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Saving/ })
    ).not.toBeInTheDocument()
  })

  it("clears a pending task on an active session-clear transition", async () => {
    const fetchMock = { calls: 0 }
    const receiptPosts: MoneyFormPayload[] = []
    const receiptGates: ReturnType<typeof deferredResponse>[] = []
    stubBoundaryReceipts(fetchMock, receiptPosts, receiptGates)
    const successToast = vi.spyOn(toast, "success")
    act(() => sessionRuntime.adopt(sessionOwnerA, true))
    const user = userEvent.setup()
    const { generationClient } = renderBoundaryMoney()
    const clientA = generationClient()
    await fillHistorical(user, {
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
      screen.queryByRole("button", { name: /Saving/ })
    ).not.toBeInTheDocument()

    await act(async () => {
      receiptGates[0].resolve(json(postedReceipt("cr-a", "CR-A", "cust1")))
    })
    expect(successToast).not.toHaveBeenCalled()
    expect(screen.queryByText("write failed")).not.toBeInTheDocument()
    expect(receiptPosts).toHaveLength(1)
    expectCacheFreeOf([clientA, clientAfterClear], "cr-a")
    successToast.mockRestore()
  })
})
