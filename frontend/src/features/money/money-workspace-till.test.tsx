import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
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

import { NewSaleContext } from "@/features/sell/use-new-sale"

import { MoneyWorkspace } from "./money-workspace"
import { SidebarProvider } from "@/components/ui/sidebar"
import { formatQar } from "@/lib/money"
import type {
  CashSessionView,
  DailyReconciliation,
  DocumentView,
  ReconciliationSource,
} from "@/lib/types"
import { nonnegativeMoney } from "./cash-shift"
import {
  deferred,
  json,
  renderMoney,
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

afterEach(() => {
  vi.unstubAllGlobals()
  restoreViewport()
  sessionRuntime.adopt(null, true)
})

describe("MoneyWorkspace explicit till lifecycle", () => {
  type TillTask = "cash-movement" | "cash-shift"
  type TillBody = {
    idempotency_key: string
    period_id: string
    amount?: string
    kind?: string
    counted_cash?: string
    memo?: string
    opening_cash?: string
  }
  type TillPost = { path: string; body: TillBody; serializedBody: string }
  type TillLedger = {
    sessions: CashSessionView[]
    failSessions: boolean
    failReconciliation: boolean
    reads: string[]
    posts: TillPost[]
    gates: ReturnType<typeof deferred<Response>>[]
    sources: ReconciliationSource[]
    cardSources: ReconciliationSource[]
  }
  const tillLabel = "Which till"
  const tillA: CashSessionView = {
    id: "till-a",
    status: "open",
    opened_by_user_id: "staff-a",
    opened_at: "2026-01-15T08:00:00Z",
    closed_at: null,
    opening_cash: "100.00",
    counted_cash: null,
    expected_cash: null,
    variance_amount: null,
    notes: "",
  }
  const tillB: CashSessionView = {
    ...tillA,
    id: "till-b",
    opened_by_user_id: "staff-b",
    opened_at: "2026-01-15T09:00:00Z",
    opening_cash: "250.00",
  }

  function closedTill(session: CashSessionView): CashSessionView {
    return {
      ...session,
      status: "closed",
      closed_at: "2026-01-15T10:00:00Z",
      counted_cash: "0.00",
      expected_cash: session.opening_cash,
      variance_amount: `-${session.opening_cash}`,
    }
  }

  function postedMovement(id: string): DocumentView {
    return {
      id,
      doc_type: "cash_movement",
      status: "posted",
      doc_number: `CM-${id}`,
      period_id: "per1",
      party_id: null,
      originating_document_id: null,
      linked_document_id: null,
      currency: "QAR",
      memo: "",
      offset_amount: null,
      posted_at: "2026-01-15T10:00:00Z",
      journal_id: null,
      tax_status: "not_configured",
      tax_applied: false,
      lines: [],
      journal_lines: [],
      settlements: [],
      original_on_account: "0.00",
    }
  }

  function stubTillLifecycle(sessions = [tillA, tillB]): TillLedger {
    const ledger: TillLedger = {
      sessions,
      failSessions: false,
      failReconciliation: false,
      reads: [],
      posts: [],
      gates: [],
      sources: [],
      cardSources: [],
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const path = new URL(input, "http://localhost").pathname
        if (init?.method === "POST") {
          if (typeof init.body !== "string")
            throw new Error("Till requests must send a JSON string body.")
          const serializedBody = init.body
          ledger.posts.push({
            path,
            body: JSON.parse(serializedBody) as TillBody,
            serializedBody,
          })
          const gate = deferred<Response>()
          ledger.gates.push(gate)
          return gate.promise
        }
        ledger.reads.push(path)
        if (path === "/api/cash-sessions")
          return ledger.failSessions
            ? json(
                { error: { code: "internal", message: "Till list failed" } },
                500
              )
            : json(ledger.sessions)
        const match = path.match(
          /^\/api\/cash-sessions\/([^/]+)\/reconciliation$/
        )
        if (match) {
          if (ledger.failReconciliation)
            return json(
              {
                error: {
                  code: "internal",
                  message: "Till reconciliation failed",
                },
              },
              500
            )
          const session = match[1] === tillB.id ? tillB : tillA
          const reconciliation: DailyReconciliation = {
            session_id: match[1],
            session_status: "open",
            opened_by_user_id: session.opened_by_user_id,
            opening_cash: session.opening_cash,
            cash_movements_in: "0.00",
            cash_movements_out: "0.00",
            cash_settlements_in: "0.00",
            cash_settlements_out: "0.00",
            expected_cash: session.opening_cash,
            counted_cash: { status: "pending", amount: null },
            variance: { status: "pending", amount: null },
            card_collected: { status: "available", amount: "0.00" },
            card_settled: { status: "available", amount: "0.00" },
            card_outstanding: { status: "available", amount: "0.00" },
            card_scope: "shop_all_posted_history",
            sources: ledger.sources,
            card_sources: ledger.cardSources,
            correction_policy: "Phase 8: investigate source documents first.",
          }
          return json(reconciliation)
        }
        if (path === "/api/periods/open")
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
              status: "open",
            },
          ])
        if (path === "/api/transaction-date")
          return json(foundationDateReadiness("2026-01-15"))
        return json([])
      })
    )
    return ledger
  }

  function amountLabel(task: TillTask) {
    return task === "cash-movement" ? "Amount" : "Counted cash"
  }
  function postLabel(task: TillTask) {
    return task === "cash-movement" ? "Save cash in or out" : "Close and print"
  }
  async function continueTill(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Continue" }))
  }
  function reconciliationReads(ledger: TillLedger) {
    return ledger.reads.filter((path) => path.endsWith("/reconciliation"))
  }
  async function selectTill(
    user: ReturnType<typeof userEvent.setup>,
    sessionId = tillA.id
  ) {
    await user.selectOptions(await screen.findByLabelText(tillLabel), sessionId)
  }
  async function chooseTillPeriod(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
  }
  async function fillTill(
    user: ReturnType<typeof userEvent.setup>,
    task: TillTask,
    amount = "10.01"
  ) {
    await selectTill(user)
    await user.type(screen.getByLabelText(amountLabel(task)), amount)
    if (task === "cash-shift") await continueTill(user)
    await chooseTillPeriod(user)
  }
  async function dispatchTill(
    user: ReturnType<typeof userEvent.setup>,
    task: TillTask,
    _sessionId = tillA.id
  ) {
    if (task === "cash-movement") {
      await user.click(
        screen.getByRole("button", { name: "Save cash in or out" })
      )
      return
    }
    for (
      let step = 0;
      step < 2 && !screen.queryByRole("button", { name: "Close and print" });
      step += 1
    ) {
      const continueButton = screen.getByRole("button", { name: "Continue" })
      await waitFor(() => expect(continueButton).toBeEnabled())
      await user.click(continueButton)
    }
    const closeButton = screen.getByRole("button", { name: "Close and print" })
    await waitFor(() => expect(closeButton).toBeEnabled())
    await user.click(closeButton)
  }
  async function refreshTills(queryClient: QueryClient) {
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: businessQueryKey(["cash-sessions"]),
        exact: true,
      })
    })
  }
  function expectTillFrozen(task: TillTask) {
    expect(screen.getByLabelText(tillLabel)).toBeDisabled()
    if (task === "cash-movement") {
      expect(screen.getByLabelText("Amount")).toBeDisabled()
      expect(screen.getByLabelText("Reason")).toBeDisabled()
      expect(screen.getByLabelText("Accounting period")).toBeDisabled()
      expect(
        screen.queryByRole("button", { name: "Close" })
      ).not.toBeInTheDocument()
      return
    }
    expect(screen.getByRole("button", { name: /^Back$/ })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Back to Cash & payments" })
    ).toBeDisabled()
    expect(
      screen.getByRole("heading", { name: "Close and print" })
    ).toBeVisible()
  }
  function expectDraftAmount(task: TillTask, typed: string) {
    const field = screen.queryByLabelText(amountLabel(task))
    if (field) {
      expect(field).toHaveValue(typed)
      return
    }
    const canonical = nonnegativeMoney(typed)
    expect(canonical).not.toBeNull()
    expect(screen.getByText("Counted").parentElement).toHaveTextContent(
      formatQar(canonical!)
    )
  }
  function stepBack() {
    return screen.getByRole("button", { name: /^Back$/ })
  }
  async function attemptMovementDismissal(
    user: ReturnType<typeof userEvent.setup>
  ) {
    const task = screen.getByRole("dialog", { name: "Cash in or out" })
    await user.keyboard("{Escape}")
    const overlay = document.querySelector<HTMLElement>(
      '[data-slot="sheet-overlay"]'
    )
    if (!overlay) throw new Error("Cash movement sheet overlay is unavailable.")
    await user.click(overlay)
    expect(screen.getByRole("dialog", { name: "Cash in or out" })).toBe(task)
    expect(task).toBeVisible()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  }

  it.each<TillTask>(["cash-movement", "cash-shift"])(
    "%s requires an explicit staff till before reconciliation or posting",
    async (task) => {
      const ledger = stubTillLifecycle()
      const user = userEvent.setup()
      renderMoney(task)
      const selector = await screen.findByLabelText(tillLabel)
      expect(selector).toHaveValue("")
      expect(
        within(selector).getByRole("option", { name: /15 Jan 2026, 11:00/ })
      ).toBeInTheDocument()
      expect(
        within(selector).getByRole("option", { name: /15 Jan 2026, 12:00/ })
      ).toBeInTheDocument()
      expect(within(selector).queryByText(/till-a/)).not.toBeInTheDocument()
      expect(within(selector).queryByText(/staff-a/)).not.toBeInTheDocument()
      await user.type(screen.getByLabelText(amountLabel(task)), "10.01")
      if (task === "cash-shift") await continueTill(user)
      await chooseTillPeriod(user)
      const action = screen.getByRole("button", {
        name: task === "cash-shift" ? "Continue" : postLabel(task),
      })
      expect(action).toBeDisabled()
      fireEvent.click(action)
      expect(
        screen.queryByRole("button", { name: "Close and print" })
      ).not.toBeInTheDocument()
      expect(reconciliationReads(ledger)).toEqual([])
      expect(ledger.posts).toEqual([])
    }
  )

  it.each<TillTask>(["cash-movement", "cash-shift"])(
    "%s retains explicitly reviewed A after the list reorders B before A",
    async (task) => {
      const ledger = stubTillLifecycle()
      const user = userEvent.setup()
      const { queryClient } = renderMoney(task)
      await fillTill(user, task)
      await waitFor(() =>
        expect(reconciliationReads(ledger)).toEqual([
          "/api/cash-sessions/till-a/reconciliation",
        ])
      )
      ledger.sessions = [tillB, tillA]
      await refreshTills(queryClient)
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
      expectDraftAmount(task, "10.01")
      await dispatchTill(user, task)
      await waitFor(() => expect(ledger.posts).toHaveLength(1))
      expect(ledger.posts[0].path).toBe(
        `/api/cash-sessions/till-a/${task === "cash-movement" ? "movements" : "close"}`
      )
      expect(ledger.posts[0].body).toMatchObject({
        period_id: "per1",
        ...(task === "cash-movement"
          ? { kind: "in", amount: "10.01" }
          : { counted_cash: "10.01" }),
      })
      expect(reconciliationReads(ledger)).not.toContain(
        "/api/cash-sessions/till-b/reconciliation"
      )
      await act(async () =>
        ledger.gates[0].resolve(
          json(
            { error: { code: "conflict", message: "Recheck selected till" } },
            409
          )
        )
      )
      expect(await screen.findByText("Till action not done")).toBeVisible()
    }
  )

  it.each<TillTask>(["cash-movement", "cash-shift"])(
    "%s clears verified removed A and keeps draft values until staff explicitly choose B",
    async (task) => {
      const ledger = stubTillLifecycle()
      const user = userEvent.setup()
      const { queryClient } = renderMoney(task)
      await fillTill(user, task, "123.45")
      ledger.sessions = [tillB]
      await refreshTills(queryClient)
      await waitFor(() => {
        expect(screen.getByLabelText(tillLabel)).toHaveValue("")
        expect(
          screen.queryByRole("option", { name: "Unavailable till · till-a" })
        ).not.toBeInTheDocument()
        expect(
          screen.getByText(
            /Choose the till to check, add or remove cash, or close/
          )
        ).toBeVisible()
      })
      if (task === "cash-shift") await user.click(stepBack())
      expectDraftAmount(task, "123.45")
      if (task === "cash-shift") await continueTill(user)
      expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
        "January"
      )
      expect(
        screen.getByRole("button", {
          name: task === "cash-shift" ? "Continue" : postLabel(task),
        })
      ).toBeDisabled()
      expect(reconciliationReads(ledger)).not.toContain(
        "/api/cash-sessions/till-b/reconciliation"
      )
      expect(ledger.posts).toEqual([])
      await selectTill(user, tillB.id)
      await waitFor(() =>
        expect(reconciliationReads(ledger)).toContain(
          "/api/cash-sessions/till-b/reconciliation"
        )
      )
      expectDraftAmount(task, "123.45")
      if (task === "cash-shift") {
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
        )
      } else {
        expect(
          screen.getByRole("button", { name: postLabel(task) })
        ).toBeEnabled()
      }
      expect(ledger.posts).toEqual([])
    }
  )

  it("retains A and the movement draft across an unavailable list and recovery", async () => {
    const ledger = stubTillLifecycle()
    const user = userEvent.setup()
    const { queryClient } = renderMoney("cash-movement")
    await fillTill(user, "cash-movement", "123.45")
    ledger.failSessions = true
    await refreshTills(queryClient)
    expect(
      await screen.findByText(/The till list is unavailable/)
    ).toBeVisible()
    expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    expect(screen.getByLabelText(tillLabel)).toBeDisabled()
    expect(ledger.posts).toEqual([])
    ledger.failSessions = false
    ledger.sessions = [tillB, tillA]
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(screen.getByLabelText("Amount")).toHaveValue("123.45")
    )
    expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
      "January"
    )
    expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    expect(reconciliationReads(ledger)).not.toContain(
      "/api/cash-sessions/till-b/reconciliation"
    )
    expect(ledger.posts).toEqual([])
  })

  it("retries A reconciliation without substituting first-listed B", async () => {
    const ledger = stubTillLifecycle([tillB, tillA])
    ledger.failReconciliation = true
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await selectTill(user)
    const failure = await screen.findByRole("alert")
    expect(within(failure).getByText("Request failed")).toBeVisible()
    expect(within(failure).getByText(/Service unavailable/)).toBeVisible()
    ledger.failReconciliation = false
    await user.click(within(failure).getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByRole("heading", { name: "Daily cash check" })
    ).toBeVisible()
    expect(reconciliationReads(ledger)).toEqual([
      "/api/cash-sessions/till-a/reconciliation",
      "/api/cash-sessions/till-a/reconciliation",
    ])
    expect(ledger.posts).toEqual([])
  })

  it("defaults one till and the only open period before canonical zero count", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await waitFor(() =>
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    )
    expect(screen.queryByLabelText("Accounting period")).not.toBeInTheDocument()
    await user.type(screen.getByLabelText("Counted cash"), "0")
    await continueTill(user)
    expect(screen.getByLabelText("Accounting period")).toHaveAttribute(
      "id",
      "close-period"
    )
    expect(
      screen.queryByRole("button", { name: "Close and print" })
    ).not.toBeInTheDocument()
    // The only open period for today is preselected, visible and changeable.
    await waitFor(() =>
      expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
        "January"
      )
    )
    // While the close is under way the step shows the live count, so the
    // till history and its "Should be —" cells step aside.
    expect(
      screen.queryByRole("columnheader", { name: "Should be" })
    ).not.toBeInTheDocument()
    const comparison = screen.getByRole("region", {
      name: "Count compared with what should be in the till",
    })
    expect(
      within(comparison).getByText("Expected").parentElement
    ).toHaveTextContent("QAR 100.00")
    expect(
      within(comparison).getByText("Counted").parentElement
    ).toHaveTextContent("QAR 0.00")
    expect(
      within(comparison).getByText("Difference").parentElement
    ).toHaveTextContent("Short")
    expect(
      within(comparison).getByText("Difference").parentElement
    ).toHaveTextContent("QAR 100.00")
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    )
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "per1",
      counted_cash: "0.00",
    })
    expect(Object.keys(ledger.posts[0].body)).toEqual([
      "idempotency_key",
      "period_id",
      "counted_cash",
    ])
    await act(async () => ledger.gates[0].resolve(json(closedTill(tillA))))
    expect(await screen.findByText("Till closed")).toBeVisible()
    expect(screen.getByText("Counted").parentElement).toHaveTextContent(
      "QAR 0.00"
    )
    expect(screen.getByRole("button", { name: "Print" })).toBeVisible()
    expect(
      screen
        .getAllByRole("button", { name: /^Back to Cash & payments$/ })
        .at(-1)!
    ).toBeVisible()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })

  it("shows the open form after closing, going Back and selecting Cash shift again", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await fillTill(user, "cash-shift", "0")
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    ledger.sessions = [closedTill(tillA)]
    await act(async () => ledger.gates[0].resolve(json(closedTill(tillA))))
    expect(await screen.findByText("Till closed")).toBeVisible()
    // The page header's back button shares this name; use the header one.
    await user.click(
      screen.getAllByRole("button", { name: "Back to Cash & payments" })[0]!
    )
    await user.click(screen.getByRole("button", { name: /^Till/ }))
    expect(
      await screen.findByRole("heading", { name: "Open till" })
    ).toBeVisible()
    expect(screen.queryByLabelText(tillLabel)).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Open till" })).toBeEnabled()
    expect(ledger.posts).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: "Open till" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    expect(ledger.posts[1].path).toBe("/api/cash-sessions")
    ledger.sessions = [closedTill(tillA), tillB]
    await act(async () => ledger.gates[1].resolve(json(tillB)))
    expect(await screen.findByText("Till opened")).toBeVisible()
    await user.click(
      screen
        .getAllByRole("button", { name: /^Back to Cash & payments$/ })
        .at(-1)!
    )
    await user.click(screen.getByRole("button", { name: /^Till/ }))
    await waitFor(() =>
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillB.id)
    )
    expect(screen.getByLabelText("Counted cash")).toHaveValue("")
  })

  it.each(["closed", "removed"] as const)(
    "shows the open form after a verified externally %s last till",
    async (outcome) => {
      const ledger = stubTillLifecycle([tillA])
      const user = userEvent.setup()
      const { queryClient } = renderMoney("cash-shift")
      await fillTill(user, "cash-shift", "12.34")
      ledger.sessions = outcome === "closed" ? [closedTill(tillA)] : []
      await refreshTills(queryClient)
      expect(
        await screen.findByRole("heading", { name: "Open till" })
      ).toBeVisible()
      expect(screen.queryByLabelText(tillLabel)).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Open till" })).toBeEnabled()
      expect(ledger.posts).toEqual([])
      ledger.sessions = [tillB]
      await refreshTills(queryClient)
      expect(await screen.findByLabelText(tillLabel)).toHaveValue("")
      expect(
        screen.queryByRole("button", { name: "Close and print" })
      ).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
      expect(reconciliationReads(ledger)).not.toContain(
        "/api/cash-sessions/till-b/reconciliation"
      )
    }
  )

  it.each<TillTask>(["cash-movement", "cash-shift"])(
    "%s rejection does not show a stale lifecycle error in the next cash action",
    async (task) => {
      const ledger = stubTillLifecycle([tillA])
      const user = userEvent.setup()
      renderMoney(task)
      await fillTill(user, task)
      await dispatchTill(user, task)
      await waitFor(() => expect(ledger.posts).toHaveLength(1))
      await act(async () =>
        ledger.gates[0].resolve(
          json(
            {
              error: {
                code: "conflict",
                message: "Previous cash action rejected",
              },
            },
            409
          )
        )
      )
      expect(await screen.findByText("Till action not done")).toBeVisible()
      if (task === "cash-shift") {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
        await user.click(
          screen.getByRole("button", { name: "Back to Cash & payments" })
        )
        await user.click(
          within(
            await screen.findByRole("alertdialog", {
              name: "Discard unsaved changes?",
            })
          ).getByRole("button", { name: "Discard" })
        )
      } else {
        await user.click(screen.getByRole("button", { name: "Close" }))
        await user.click(
          within(
            await screen.findByRole("alertdialog", {
              name: "Discard unsaved changes?",
            })
          ).getByRole("button", { name: "Discard" })
        )
      }
      await user.click(
        screen.getByRole("button", {
          name: task === "cash-movement" ? /^Till/ : /^Cash in or out/,
        })
      )
      expect(await screen.findByLabelText(tillLabel)).toHaveValue(tillA.id)
      expect(screen.queryByText("Till action not done")).not.toBeInTheDocument()
      expect(
        screen.queryByText(/Previous cash action rejected/)
      ).not.toBeInTheDocument()
      expect(ledger.posts).toHaveLength(1)
    }
  )

  it("shows the accounting period name in close confirmation while posting its exact ID", async () => {
    const randomUUID = vi
      .spyOn(crypto, "randomUUID")
      .mockReturnValue("11111111-2222-4333-8444-555555555555")
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await fillTill(user, "cash-shift", "12.3")
    const comparison = await screen.findByRole("region", {
      name: "Count compared with what should be in the till",
    })
    expect(
      within(comparison).getByText("Expected").parentElement
    ).toHaveTextContent("QAR 100.00")
    expect(
      within(comparison).getByText("Counted").parentElement
    ).toHaveTextContent("QAR 12.30")
    expect(
      screen.queryByRole("button", { name: "Close and print" })
    ).not.toBeInTheDocument()
    await continueTill(user)
    expect(screen.getByText("Accounting period: January")).toBeVisible()
    expect(screen.queryByText("per1")).not.toBeInTheDocument()
    expect(screen.queryByText("till-a")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Close and print" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "per1",
      counted_cash: "12.30",
    })
    expect(Object.keys(ledger.posts[0].body)).toEqual([
      "idempotency_key",
      "period_id",
      "counted_cash",
    ])
    expect(ledger.posts[0].serializedBody).toBe(
      '{"idempotency_key":"cc-11111111222243338444555555555555","period_id":"per1","counted_cash":"12.30"}'
    )
    await act(async () => ledger.gates[0].resolve(json(closedTill(tillA))))
    expect(await screen.findByText("Till closed")).toBeVisible()
    randomUUID.mockRestore()
  })

  it("gates movement on positive exact money and preserves a large decimal without Number rounding", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-movement")
    await waitFor(() =>
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    )
    await chooseTillPeriod(user)
    for (const amount of ["0", "-0.01", "1.001", "1e2", "invalid"]) {
      fireEvent.change(screen.getByLabelText("Amount"), {
        target: { value: amount },
      })
      expect(
        screen.getByRole("button", { name: "Save cash in or out" })
      ).toBeDisabled()
    }
    fireEvent.change(screen.getByLabelText("Amount"), {
      target: { value: "9007199254740993.01" },
    })
    await user.click(screen.getByRole("button", { name: "Cash out" }))
    await dispatchTill(user, "cash-movement")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "per1",
      kind: "out",
      amount: "9007199254740993.01",
    })
    await act(async () =>
      ledger.gates[0].resolve(json(postedMovement("movement-exact")))
    )
    expect(await screen.findByText("Cash in or out saved")).toBeVisible()
  })

  it.each<TillTask>(["cash-movement", "cash-shift"])(
    "%s synchronously claims one dispatch and locks pending edits, target and dismissal",
    async (task) => {
      const ledger = stubTillLifecycle()
      const user = userEvent.setup()
      const { queryClient } = renderMoney(task)
      await fillTill(user, task)
      if (task === "cash-shift") {
        const reviewContinue = screen.getByRole("button", { name: "Continue" })
        await waitFor(() => expect(reviewContinue).toBeEnabled())
        await user.click(reviewContinue)
        expect(screen.getByLabelText(tillLabel)).toBeDisabled()
      }
      const postButton = screen.getByRole("button", { name: postLabel(task) })
      act(() => {
        fireEvent.click(postButton)
        fireEvent.click(postButton)
      })
      await waitFor(() => expect(ledger.posts).toHaveLength(1))
      ledger.sessions = [closedTill(tillA), tillB]
      await refreshTills(queryClient)
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
      expectTillFrozen(task)
      fireEvent.change(screen.getByLabelText(tillLabel), {
        target: { value: tillB.id },
      })
      if (task === "cash-movement") {
        fireEvent.change(screen.getByLabelText(amountLabel(task)), {
          target: { value: "999" },
        })
        await attemptMovementDismissal(user)
      } else {
        await user.keyboard("{Escape}")
        fireEvent.click(
          screen.getByRole("button", { name: "Back to Cash & payments" })
        )
      }
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
      expectDraftAmount(task, "10.01")
      if (task === "cash-shift") {
        expect(
          screen.getByRole("heading", { name: "Close and print" })
        ).toBeVisible()
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      } else
        expect(
          screen.getByRole("dialog", { name: "Cash in or out" })
        ).toBeVisible()
      expect(ledger.posts).toHaveLength(1)
      await act(async () =>
        ledger.gates[0].resolve(
          json({ error: { code: "conflict", message: "Review count" } }, 409)
        )
      )
      expect(await screen.findByText("Till action not done")).toBeVisible()
    }
  )

  it.each<TillTask>(["cash-movement", "cash-shift"])(
    "%s keeps unknown exact retry after later 400/409 and disappearance of A",
    async (task) => {
      const ledger = stubTillLifecycle()
      const user = userEvent.setup()
      const { queryClient } = renderMoney(task)
      await fillTill(user, task, "25.1")
      await dispatchTill(user, task)
      await waitFor(() => expect(ledger.posts).toHaveLength(1))
      await act(async () =>
        ledger.gates[0].reject(new TypeError("Response lost after dispatch"))
      )
      expect(
        await screen.findByText("We couldn’t confirm the till action")
      ).toBeVisible()
      expectTillFrozen(task)
      if (task === "cash-movement") {
        await attemptMovementDismissal(user)
        expect(ledger.posts).toHaveLength(1)
      }
      ledger.sessions = [tillB]
      await refreshTills(queryClient)
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
      expectDraftAmount(task, "25.1")
      fireEvent.change(screen.getByLabelText(tillLabel), {
        target: { value: tillB.id },
      })
      if (task === "cash-movement") {
        fireEvent.change(screen.getByLabelText(amountLabel(task)), {
          target: { value: "999" },
        })
      }
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
      expectDraftAmount(task, "25.1")
      for (const [status, code] of [
        [400, "validation_failed"],
        [409, "conflict"],
      ] as const) {
        await user.click(
          screen.getByRole("button", {
            name: postLabel(task),
          })
        )
        const postIndex = ledger.posts.length - 1
        expect(ledger.posts[postIndex]).toEqual(ledger.posts[0])
        await act(async () =>
          ledger.gates[postIndex].resolve(
            json(
              {
                error: {
                  code,
                  message:
                    "This rejection cannot resolve the previous unknown outcome",
                },
              },
              status
            )
          )
        )
        expect(
          await screen.findByText("We couldn’t confirm the till action")
        ).toBeVisible()
        expect(
          screen.queryByText("Till action not done")
        ).not.toBeInTheDocument()
        expectTillFrozen(task)
        if (task === "cash-movement") {
          await attemptMovementDismissal(user)
          expect(ledger.posts).toHaveLength(postIndex + 1)
        }
      }
      await user.click(screen.getByRole("button", { name: postLabel(task) }))
      expect(ledger.posts[3]).toEqual(ledger.posts[0])
      expect(ledger.posts[0].body).toMatchObject({
        period_id: "per1",
        ...(task === "cash-movement"
          ? { kind: "in", amount: "25.10" }
          : { counted_cash: "25.10" }),
      })
      await act(async () =>
        ledger.gates[3].resolve(
          json(
            task === "cash-movement"
              ? postedMovement("movement-recovered")
              : closedTill(tillA)
          )
        )
      )
      expect(
        await screen.findByText(
          task === "cash-movement" ? "Cash in or out saved" : "Till closed"
        )
      ).toBeVisible()
      expect(reconciliationReads(ledger)).not.toContain(
        "/api/cash-sessions/till-b/reconciliation"
      )
    }
  )

  it.each<TillTask>(["cash-movement", "cash-shift"])(
    "%s permits correction and explicit replacement after its first recognized rejection",
    async (task) => {
      const ledger = stubTillLifecycle()
      const user = userEvent.setup()
      renderMoney(task)
      await fillTill(user, task)
      await dispatchTill(user, task)
      await waitFor(() => expect(ledger.posts).toHaveLength(1))
      await act(async () =>
        ledger.gates[0].resolve(
          json(
            { error: { code: "conflict", message: "Count requires review" } },
            409
          )
        )
      )
      expect(await screen.findByText("Till action not done")).toBeVisible()
      expect(
        screen.queryByText("We couldn’t confirm the till action")
      ).not.toBeInTheDocument()
      expect(screen.getByText(/Count requires review/)).toBeVisible()
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      if (task === "cash-shift") {
        expect(
          screen.getByRole("heading", { name: "Count cash" })
        ).toBeVisible()
      }
      expect(screen.getByLabelText(tillLabel)).toBeEnabled()
      expect(screen.getByLabelText(amountLabel(task))).toBeEnabled()
      if (task === "cash-movement")
        expect(screen.getByLabelText("Accounting period")).toBeEnabled()
      await selectTill(user, tillB.id)
      await user.clear(screen.getByLabelText(amountLabel(task)))
      await user.type(screen.getByLabelText(amountLabel(task)), "12.02")
      await dispatchTill(user, task, tillB.id)
      await waitFor(() => expect(ledger.posts).toHaveLength(2))
      expect(ledger.posts[1].path).toBe(
        `/api/cash-sessions/till-b/${task === "cash-movement" ? "movements" : "close"}`
      )
      expect(ledger.posts[1].body.idempotency_key).toBe(
        ledger.posts[0].body.idempotency_key
      )
      expect(ledger.posts[1].body).toMatchObject(
        task === "cash-movement"
          ? { amount: "12.02" }
          : { counted_cash: "12.02" }
      )
      await act(async () =>
        ledger.gates[1].resolve(
          json(
            task === "cash-movement"
              ? postedMovement("movement-corrected")
              : closedTill(tillB)
          )
        )
      )
      expect(
        await screen.findByText(
          task === "cash-movement" ? "Cash in or out saved" : "Till closed"
        )
      ).toBeVisible()
    }
  )

  it.each([
    { name: "wrong session ID", response: closedTill(tillB) },
    { name: "session still open", response: tillA },
    { name: "empty response", response: null },
  ])(
    "keeps a $name close response unknown and retries the original close",
    async ({ response }) => {
      const ledger = stubTillLifecycle([tillA])
      const user = userEvent.setup()
      const { queryClient } = renderMoney("cash-shift")
      await fillTill(user, "cash-shift", "0")
      await dispatchTill(user, "cash-shift")
      await waitFor(() => expect(ledger.posts).toHaveLength(1))
      await act(async () => ledger.gates[0].resolve(json(response)))
      expect(
        await screen.findByText("We couldn’t confirm the till action")
      ).toBeVisible()
      expect(screen.queryByText("Till closed")).not.toBeInTheDocument()
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      expectTillFrozen("cash-shift")
      ledger.sessions = [closedTill(tillA), tillB]
      await refreshTills(queryClient)
      await user.click(screen.getByRole("button", { name: "Close and print" }))
      await waitFor(() => expect(ledger.posts).toHaveLength(2))
      expect(ledger.posts[1]).toEqual(ledger.posts[0])
      await act(async () => ledger.gates[1].resolve(json(closedTill(tillA))))
      expect(await screen.findByText("Till closed")).toBeVisible()
    }
  )

  it("returns to Money after the last till disappears on the close step", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    const { queryClient } = renderMoney("cash-shift")
    await fillTill(user, "cash-shift", "12.30")
    await continueTill(user)
    expect(
      screen.getByRole("heading", { name: "Close and print" })
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Back to Cash & payments" })
    ).toBeDisabled()
    ledger.sessions = []
    await refreshTills(queryClient)
    expect(
      await screen.findByRole("heading", { name: "Open till" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Open till" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].path).toBe("/api/cash-sessions")
    expect(ledger.posts[0].body).toEqual({ opening_cash: "0.00" })
    ledger.sessions = [tillB]
    await act(async () => ledger.gates[0].resolve(json(tillB)))
    expect(await screen.findByText("Till opened")).toBeVisible()
    await user.click(
      screen
        .getAllByRole("button", { name: /^Back to Cash & payments$/ })
        .at(-1)!
    )
    expect(await screen.findByRole("button", { name: /^Till/ })).toBeVisible()
    expect(screen.queryByText("Till opened")).not.toBeInTheDocument()
  })

  it("asks before leaving an edited opening float or counted cash", async () => {
    const ledger = stubTillLifecycle([])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    expect(await screen.findByLabelText("Starting cash")).toHaveValue("0.00")
    await user.click(
      screen.getByRole("button", { name: "Back to Cash & payments" })
    )
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^Till/ })).toBeVisible()
    await user.click(screen.getByRole("button", { name: /^Till/ }))
    fireEvent.change(await screen.findByLabelText("Starting cash"), {
      target: { value: "15.00" },
    })
    await user.click(
      screen.getByRole("button", { name: "Back to Cash & payments" })
    )
    const openingDialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    await user.click(
      within(openingDialog).getByRole("button", { name: "Keep editing" })
    )
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Starting cash")).toHaveValue("15.00")
    await user.click(
      screen.getByRole("button", { name: "Back to Cash & payments" })
    )
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard" })
    )
    await user.click(await screen.findByRole("button", { name: /^Till/ }))
    expect(await screen.findByLabelText("Starting cash")).toHaveValue("0.00")
    expect(ledger.posts).toEqual([])
  })

  it("keeps StepFlow back inside a dirty close and confirms page back", async () => {
    stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await waitFor(() =>
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    )
    await user.type(screen.getByLabelText("Counted cash"), "12.30")
    await continueTill(user)
    await user.click(stepBack())
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Counted cash")).toHaveValue("12.30")
    expect(screen.getByRole("heading", { name: "Count cash" })).toBeVisible()
    await user.click(
      screen.getByRole("button", { name: "Back to Cash & payments" })
    )
    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    await user.click(
      within(dialog).getByRole("button", { name: "Keep editing" })
    )
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Counted cash")).toHaveValue("12.30")
    await user.click(
      screen.getByRole("button", { name: "Back to Cash & payments" })
    )
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard" })
    )
    await user.click(await screen.findByRole("button", { name: /^Till/ }))
    expect(await screen.findByLabelText("Counted cash")).toHaveValue("")
  })

  it("treats a close 200 without valid money figures as uncertain", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await fillTill(user, "cash-shift", "0")
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    await act(async () =>
      ledger.gates[0].resolve(
        json({
          ...closedTill(tillA),
          expected_cash: "100",
          counted_cash: null,
          variance_amount: "not-money",
        })
      )
    )
    expect(
      await screen.findByText("We couldn’t confirm the till action")
    ).toBeVisible()
    expect(screen.queryByText("Till closed")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Print" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "New sale" })
    ).not.toBeInTheDocument()
    expectTillFrozen("cash-shift")
    expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    fireEvent.click(
      screen.getByRole("button", { name: "Back to Cash & payments" })
    )
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Close and print" })
    ).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Close and print" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    expect(ledger.posts[1]).toEqual(ledger.posts[0])
    expect(ledger.posts[1].serializedBody).toBe(ledger.posts[0].serializedBody)
    await act(async () => ledger.gates[1].resolve(json(closedTill(tillA))))
    expect(await screen.findByText("Till closed")).toBeVisible()
    expect(screen.getByRole("button", { name: "Print" })).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "New sale" })
    ).not.toBeInTheDocument()
    expect(
      screen
        .getAllByRole("button", { name: /^Back to Cash & payments$/ })
        .at(-1)!
    ).toBeVisible()
  })

  it.each([
    ["opened", "Till opened"],
    ["closed", "Till closed"],
  ] as const)(
    "moves focus to the %s till success heading",
    async (outcome, title) => {
      const ledger = stubTillLifecycle(outcome === "opened" ? [] : [tillA])
      const user = userEvent.setup()
      renderMoney("cash-shift")
      if (outcome === "opened") {
        fireEvent.change(await screen.findByLabelText("Starting cash"), {
          target: { value: "15" },
        })
        await user.click(screen.getByRole("button", { name: "Open till" }))
        await waitFor(() => expect(ledger.posts).toHaveLength(1))
        ledger.sessions = [tillB]
        await act(async () => ledger.gates[0].resolve(json(tillB)))
      } else {
        await fillTill(user, "cash-shift", "0")
        await dispatchTill(user, "cash-shift")
        await waitFor(() => expect(ledger.posts).toHaveLength(1))
        await act(async () => ledger.gates[0].resolve(json(closedTill(tillA))))
      }
      const heading = await screen.findByRole("heading", { name: title })
      expect(heading).toHaveAttribute("tabindex", "-1")
      expect(heading).toHaveFocus()
    }
  )

  it("offers Start a sale after the till opens", async () => {
    const ledger = stubTillLifecycle([])
    const openSale = vi.fn()
    const user = userEvent.setup()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <NewSaleContext.Provider
          value={{ openSale, sellTo: vi.fn(), warmSale: vi.fn() }}
        >
          <SidebarProvider>
            <MoneyWorkspace initialTab="cash-shift" />
          </SidebarProvider>
        </NewSaleContext.Provider>
      </QueryClientProvider>
    )
    expect(
      await screen.findByRole("heading", { name: "Open till" })
    ).toBeVisible()
    fireEvent.change(screen.getByLabelText("Starting cash"), {
      target: { value: "-1" },
    })
    expect(screen.getByRole("button", { name: "Open till" })).toBeDisabled()
    expect(ledger.posts).toEqual([])
    fireEvent.change(screen.getByLabelText("Starting cash"), {
      target: { value: "15" },
    })
    await user.click(screen.getByRole("button", { name: "Open till" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].path).toBe("/api/cash-sessions")
    expect(ledger.posts[0].body).toEqual({ opening_cash: "15.00" })
    ledger.sessions = [tillA]
    await act(async () => ledger.gates[0].resolve(json(tillA)))
    expect(await screen.findByText("Till opened")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Print" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Start another" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "New sale" }))
    expect(openSale).toHaveBeenCalledTimes(1)
    expect(openSale).toHaveBeenCalledWith()
  })

  it("closes a matching count with the same fields and shows no difference first", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await waitFor(() =>
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    )
    await user.type(screen.getByLabelText("Counted cash"), "100")
    await continueTill(user)
    await chooseTillPeriod(user)
    const comparison = screen.getByRole("region", {
      name: "Count compared with what should be in the till",
    })
    expect(
      within(comparison).getByText("Difference").parentElement
    ).toHaveTextContent("No difference")
    expect(
      screen.queryByRole("button", { name: "Close and print" })
    ).not.toBeInTheDocument()
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "per1",
      counted_cash: "100.00",
    })
  })

  it("fills counted cash from notes and coins and does not post those counts", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await waitFor(() =>
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    )
    await user.click(
      screen.getByRole("button", { name: "Count notes and coins" })
    )
    await user.type(screen.getByLabelText("QAR 10.00"), "2")
    expect(screen.getByLabelText("Counted cash")).toHaveValue("20.00")
    fireEvent.change(screen.getByLabelText("QAR 0.25"), {
      target: { value: "1.5" },
    })
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    fireEvent.change(screen.getByLabelText("QAR 0.25"), {
      target: { value: "" },
    })
    await continueTill(user)
    expect(screen.queryByLabelText("Counted cash")).not.toBeInTheDocument()
    await user.click(stepBack())
    expect(screen.getByLabelText("Counted cash")).toHaveValue("20.00")
    await continueTill(user)
    await chooseTillPeriod(user)
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "per1",
      counted_cash: "20.00",
    })
  })

  it("labels shop-wide card figures and hides raw till method names", async () => {
    const ledger = stubTillLifecycle([tillA])
    ledger.sources = [
      {
        document_id: "d1",
        doc_number: "MV-1",
        doc_type: "cash_movement",
        method: "cash_movement",
        direction: "in",
        amount: "5.00",
      },
      {
        document_id: "d2",
        doc_number: "ST-1",
        doc_type: "sale",
        method: "card_terminal",
        direction: "in",
        amount: "8.00",
      },
    ]
    ledger.cardSources = [
      {
        document_id: "d2",
        doc_number: "ST-1",
        doc_type: "sale",
        method: "card_terminal",
        direction: "out",
        amount: "8.00",
      },
    ]
    const user = userEvent.setup()
    renderMoney("cash-shift")
    expect(
      await screen.findByRole("heading", { name: "Daily cash check" })
    ).toBeVisible()
    expect(screen.getByText("Cash in or out")).toBeVisible()
    expect(screen.getByText("Shop-wide card totals")).toBeVisible()
    expect(screen.getByText(/separate from this till/)).toBeVisible()
    expect(screen.queryByText(/cash_movement/)).not.toBeInTheDocument()
    expect(screen.queryByText(/card_terminal/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Phase 8/)).not.toBeInTheDocument()
    expect(screen.queryByText(/till-a/)).not.toBeInTheDocument()
    await user.type(screen.getByLabelText("Counted cash"), "90")
    await continueTill(user)
    expect(screen.getByText(/Card \(shop-wide\)/)).toBeVisible()
    expect(
      screen.getByText("Shop-wide, not cash counted in this till.")
    ).toBeVisible()
  })

  it("leads Cash in or out with its form and keeps the till summary collapsed", async () => {
    stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-movement")
    await waitFor(() =>
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    )
    await waitFor(() =>
      expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
        "January"
      )
    )
    expect(screen.getByLabelText("Amount")).toHaveAccessibleDescription(
      "Amount in QAR."
    )
    expect(
      screen.queryByRole("heading", { name: "Daily cash check" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("columnheader", { name: "Start cash" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Till summary" }))
    expect(
      await screen.findByRole("heading", { name: "Daily cash check" })
    ).toBeVisible()
  })

  it("sends a cash movement reason and retries that same command", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-movement")
    await waitFor(() =>
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    )
    await user.type(screen.getByLabelText("Amount"), "10.01")
    await user.type(screen.getByLabelText("Reason"), "Bank drop")
    await chooseTillPeriod(user)
    await dispatchTill(user, "cash-movement")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "per1",
      kind: "in",
      amount: "10.01",
      memo: "Bank drop",
    })
    await act(async () =>
      ledger.gates[0].reject(new TypeError("Response lost after dispatch"))
    )
    expect(
      await screen.findByText("We couldn’t confirm the till action")
    ).toBeVisible()
    expect(screen.getByLabelText("Reason")).toHaveValue("Bank drop")
    expect(screen.getByLabelText("Reason")).toBeDisabled()
    await user.click(
      screen.getByRole("button", { name: "Save cash in or out" })
    )
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    expect(ledger.posts[1]).toEqual(ledger.posts[0])
  })

  it.each(["success", "rejection"] as const)(
    "retires late business-A movement %s without unlocking business-B pending work",
    async (outcome) => {
      const sessionOwnerA = {
        id: "u1",
        username: "books",
        role: "owner" as const,
        current_business: {
          business_id: "till-biz-a",
          display_name: "Till Biz A",
        },
      }
      const sessionOwnerB = {
        ...sessionOwnerA,
        current_business: {
          business_id: "till-biz-b",
          display_name: "Till Biz B",
        },
      }
      const ledger = stubTillLifecycle([tillA])
      const user = userEvent.setup()
      act(() => sessionRuntime.adopt(sessionOwnerA, true))
      let activeClient!: QueryClient
      render(
        <SessionWorkspaceBoundary>
          {(client) => {
            activeClient = client
            return (
              <SidebarProvider>
                <MoneyWorkspace initialTab="cash-movement" />
              </SidebarProvider>
            )
          }}
        </SessionWorkspaceBoundary>
      )
      const clientA = activeClient
      await fillTill(user, "cash-movement", "11.01")
      await dispatchTill(user, "cash-movement")
      await waitFor(() => expect(ledger.posts).toHaveLength(1))
      ledger.sessions = [tillB]
      act(() => sessionRuntime.adopt(sessionOwnerB, true))
      await waitFor(() =>
        expect(screen.getByLabelText(tillLabel)).toHaveValue(tillB.id)
      )
      expect(screen.getByLabelText("Amount")).toHaveValue("")
      // Business B preselects its own only open period afresh.
      expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
        "January"
      )
      const clientB = activeClient
      expect(clientB).not.toBe(clientA)
      await user.type(screen.getByLabelText("Amount"), "22.02")
      await chooseTillPeriod(user)
      await dispatchTill(user, "cash-movement", tillB.id)
      await waitFor(() => expect(ledger.posts).toHaveLength(2))
      await act(async () =>
        ledger.gates[0].resolve(
          outcome === "success"
            ? json(postedMovement("movement-retired-a"))
            : json(
                { error: { code: "conflict", message: "Retired A rejection" } },
                409
              )
        )
      )
      expectTillFrozen("cash-movement")
      await attemptMovementDismissal(user)
      expect(ledger.posts).toHaveLength(2)
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillB.id)
      expect(screen.getByLabelText("Amount")).toHaveValue("22.02")
      expect(screen.queryByText("Cash in or out saved")).not.toBeInTheDocument()
      expect(screen.queryByText("Till action not done")).not.toBeInTheDocument()
      for (const client of [clientA, clientB])
        expect(
          JSON.stringify(
            client
              .getQueryCache()
              .getAll()
              .map((query) => query.state.data)
          )
        ).not.toContain("movement-retired-a")
      expect(ledger.posts[1].path).toBe("/api/cash-sessions/till-b/movements")
      await act(async () =>
        ledger.gates[1].resolve(json(postedMovement("movement-current-b")))
      )
      expect(await screen.findByText("Cash in or out saved")).toBeVisible()
      expect(
        screen.getByRole("link", { name: "View saved record" })
      ).toHaveAttribute("href", "/documents/movement-current-b")
    }
  )
})
