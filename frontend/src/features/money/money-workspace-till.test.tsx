import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { setShopLocation } from "@/lib/shop-location"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import type { QueryClient } from "@tanstack/react-query"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { MoneyWorkspace } from "./money-workspace"
import { SidebarProvider } from "@/components/ui/sidebar"
import type {
  CashSessionView,
  DailyReconciliation,
  DocumentView,
} from "@/lib/types"
import {
  deferred,
  json,
  renderMoney,
  restoreViewport,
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

const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({ toast: toasts }))

// Close and print opens the browser print dialog once the close is shown.
beforeEach(() => {
  vi.spyOn(window, "print").mockImplementation(() => undefined)
})

afterEach(() => {
  vi.mocked(window.print).mockRestore()
  vi.unstubAllGlobals()
  restoreViewport()
  setShopLocation(null)
  sessionRuntime.adopt(null, true)
  toasts.success.mockReset()
  toasts.warning.mockReset()
  toasts.error.mockReset()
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
  }
  const tillLabel = "Which till"
  /** What the till field shows for each open till and for no choice. */
  const tillText = {
    "till-a": "Opened 15 Jan 2026, 11:00",
    "till-b": "Opened 15 Jan 2026, 12:00",
  }
  const noTillText = "Choose an open till"
  /** The till the field holds, read from the select's own value. */
  function chosenTill() {
    return screen
      .getByLabelText(tillLabel)
      .closest('[data-slot="record-field-row"]')
      ?.querySelector<HTMLInputElement>('input[aria-hidden="true"]')?.value
  }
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
            sources: [],
            card_sources: [],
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
    return task === "cash-movement"
      ? "Save deposit or withdrawal"
      : "Close and print"
  }
  function sheetName(task: TillTask) {
    return task === "cash-movement" ? "Bank deposit or withdrawal" : "Till"
  }
  function reconciliationReads(ledger: TillLedger) {
    return ledger.reads.filter((path) => path.endsWith("/reconciliation"))
  }
  async function selectTill(
    user: ReturnType<typeof userEvent.setup>,
    sessionId = tillA.id
  ) {
    await user.click(await screen.findByLabelText(tillLabel))
    await user.click(
      await screen.findByRole("option", {
        name: tillText[sessionId as keyof typeof tillText],
      })
    )
  }
  /** The single open period holding today is picked without asking. */
  async function periodSettled() {
    await screen.findByRole("dialog")
    await waitFor(() => expectPeriodAutomatic())
  }
  function expectPeriodAutomatic() {
    expect(
      screen.queryByRole("combobox", { name: "Accounting period" })
    ).not.toBeInTheDocument()
  }
  async function fillTill(
    user: ReturnType<typeof userEvent.setup>,
    task: TillTask,
    amount = "10.01"
  ) {
    await selectTill(user)
    await user.type(screen.getByLabelText(amountLabel(task)), amount)
    await periodSettled()
  }
  async function dispatchTill(
    user: ReturnType<typeof userEvent.setup>,
    task: TillTask
  ) {
    const post = screen.getByRole("button", { name: postLabel(task) })
    await waitFor(() => expect(post).toBeEnabled())
    await user.click(post)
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
    expect(screen.getByLabelText(amountLabel(task))).toBeDisabled()
    if (task === "cash-movement")
      expect(screen.getByLabelText("Note")).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Close" })
    ).not.toBeInTheDocument()
  }
  function expectDraftAmount(task: TillTask, typed: string) {
    expect(screen.getByLabelText(amountLabel(task))).toHaveValue(typed)
  }
  async function attemptDismissal(
    user: ReturnType<typeof userEvent.setup>,
    task: TillTask
  ) {
    const sheet = screen.getByRole("dialog", { name: sheetName(task) })
    await user.keyboard("{Escape}")
    const overlay = document.querySelector<HTMLElement>(
      '[data-slot="sheet-overlay"]'
    )
    if (!overlay) throw new Error("Till sheet overlay is unavailable.")
    await user.click(overlay)
    expect(screen.getByRole("dialog", { name: sheetName(task) })).toBe(sheet)
    expect(sheet).toBeVisible()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  }
  /** The page closes the sheet, then opens the same task again. */
  async function reopen(
    rerenderMoney: (props: { open: boolean; onTaskClosed: () => void }) => void,
    onTaskClosed: () => void
  ) {
    rerenderMoney({ open: false, onTaskClosed })
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    rerenderMoney({ open: true, onTaskClosed })
    await screen.findByRole("dialog")
  }
  async function confirmDiscard(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Discard unsaved changes?",
        })
      ).getByRole("button", { name: "Discard" })
    )
  }
  async function expectMovementSaved() {
    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith(
        "Bank deposit or withdrawal saved."
      )
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
  }

  it("requires an explicit staff till before reconciliation or closing", async () => {
    const ledger = stubTillLifecycle()
    const user = userEvent.setup()
    renderMoney("cash-shift")
    const selector = await screen.findByLabelText(tillLabel)
    expect(selector).toHaveTextContent(noTillText)
    await user.click(selector)
    const choices = await screen.findByRole("listbox")
    expect(
      within(choices).getByRole("option", { name: /15 Jan 2026, 11:00/ })
    ).toBeInTheDocument()
    expect(
      within(choices).getByRole("option", { name: /15 Jan 2026, 12:00/ })
    ).toBeInTheDocument()
    expect(within(choices).queryByText(/till-a/)).not.toBeInTheDocument()
    expect(within(choices).queryByText(/staff-a/)).not.toBeInTheDocument()
    await user.keyboard("{Escape}")
    await user.type(screen.getByLabelText("Counted cash"), "10.01")
    await periodSettled()
    const action = screen.getByRole("button", { name: "Close and print" })
    expect(action).toBeDisabled()
    fireEvent.click(action)
    expect(reconciliationReads(ledger)).toEqual([])
    expect(ledger.posts).toEqual([])
  })

  it("retains explicitly reviewed A for the close after the list reorders B before A", async () => {
    const ledger = stubTillLifecycle()
    const user = userEvent.setup()
    const { queryClient } = renderMoney("cash-shift")
    await fillTill(user, "cash-shift")
    await waitFor(() =>
      expect(reconciliationReads(ledger)).toEqual([
        "/api/cash-sessions/till-a/reconciliation",
      ])
    )
    ledger.sessions = [tillB, tillA]
    await refreshTills(queryClient)
    expect(chosenTill()).toBe("till-a")
    expectDraftAmount("cash-shift", "10.01")
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].path).toBe("/api/cash-sessions/till-a/close")
    expect(ledger.posts[0].body).toMatchObject({
      period_id: "per1",
      counted_cash: "10.01",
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
  })

  it("clears verified removed A and keeps the movement draft until staff explicitly choose B", async () => {
    const ledger = stubTillLifecycle()
    const user = userEvent.setup()
    const { queryClient } = renderMoney("cash-movement")
    await fillTill(user, "cash-movement", "123.45")
    ledger.sessions = [tillB]
    await refreshTills(queryClient)
    await waitFor(() => {
      expect(chosenTill()).toBe("")
      expect(
        screen.queryByRole("option", { name: "Unavailable till · till-a" })
      ).not.toBeInTheDocument()
      expect(screen.getByText("Choose a till.")).toBeVisible()
    })
    expectDraftAmount("cash-movement", "123.45")
    expectPeriodAutomatic()
    expect(
      screen.getByRole("button", { name: "Save deposit or withdrawal" })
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
    expectDraftAmount("cash-movement", "123.45")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save deposit or withdrawal" })
      ).toBeEnabled()
    )
    expect(ledger.posts).toEqual([])
  })

  it("retains A across an unavailable list and retries A reconciliation without substituting B", async () => {
    let ledger = stubTillLifecycle()
    const user = userEvent.setup()
    const movement = renderMoney("cash-movement")
    await fillTill(user, "cash-movement", "123.45")
    ledger.failSessions = true
    await refreshTills(movement.queryClient)
    expect(
      await screen.findByText("Tills couldn’t be loaded. Your choice is kept.")
    ).toBeVisible()
    expect(chosenTill()).toBe("till-a")
    expect(screen.getByLabelText(tillLabel)).toBeDisabled()
    expect(ledger.posts).toEqual([])
    ledger.failSessions = false
    ledger.sessions = [tillB, tillA]
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(screen.getByLabelText("Amount")).toHaveValue("123.45")
    )
    expectPeriodAutomatic()
    expect(chosenTill()).toBe("till-a")
    expect(reconciliationReads(ledger)).not.toContain(
      "/api/cash-sessions/till-b/reconciliation"
    )
    expect(ledger.posts).toEqual([])
    movement.unmount()

    // A failed reconciliation for A is retried for A, never first-listed B.
    ledger = stubTillLifecycle([tillB, tillA])
    ledger.failReconciliation = true
    renderMoney("cash-shift")
    await selectTill(user)
    await user.click(screen.getByRole("button", { name: "Till summary" }))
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

  it("closes a defaulted till from the count form with the exact period ID and command key", async () => {
    const randomUUID = vi
      .spyOn(crypto, "randomUUID")
      .mockReturnValue("11111111-2222-4333-8444-555555555555")
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await waitFor(() => expect(chosenTill()).toBe("till-a"))
    // Notes and coins fill the counted cash; their counts are never posted.
    await user.click(
      screen.getByRole("button", { name: "Count notes and coins" })
    )
    await user.type(screen.getByLabelText("QAR 10.00"), "2")
    expect(screen.getByLabelText("Counted cash")).toHaveValue("20.00")
    fireEvent.change(screen.getByLabelText("QAR 0.25"), {
      target: { value: "1.5" },
    })
    // The only open period for today is picked without asking.
    await periodSettled()
    expect(
      screen.getByRole("button", { name: "Close and print" })
    ).toBeDisabled()
    fireEvent.change(screen.getByLabelText("QAR 0.25"), {
      target: { value: "" },
    })
    expect(screen.getByLabelText("Counted cash")).toHaveValue("20.00")
    const comparison = () =>
      screen.getByRole("region", {
        name: "Count compared with what should be in the till",
      })
    const figure = (label: string) =>
      within(comparison()).getByText(label).parentElement
    // A matching count shows no difference.
    await user.clear(screen.getByLabelText("Counted cash"))
    await user.type(screen.getByLabelText("Counted cash"), "100")
    await waitFor(() =>
      expect(figure("Difference")).toHaveTextContent("No difference")
    )
    await user.clear(screen.getByLabelText("Counted cash"))
    await user.type(screen.getByLabelText("Counted cash"), "12.3")
    expect(figure("Expected")).toHaveTextContent("QAR 100.00")
    expect(figure("Counted")).toHaveTextContent("QAR 12.30")
    expect(screen.queryByText("per1")).not.toBeInTheDocument()
    expect(screen.queryByText("till-a")).not.toBeInTheDocument()
    await user.clear(screen.getByLabelText("Counted cash"))
    await user.type(screen.getByLabelText("Counted cash"), "0")
    // While closing, the live count replaces the till history and its
    // "Should be —" cells.
    expect(
      screen.queryByRole("columnheader", { name: "Should be" })
    ).not.toBeInTheDocument()
    expect(figure("Expected")).toHaveTextContent("QAR 100.00")
    expect(figure("Counted")).toHaveTextContent("QAR 0.00")
    expect(figure("Difference")).toHaveTextContent("Short")
    expect(figure("Difference")).toHaveTextContent("QAR 100.00")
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
    expect(ledger.posts[0].serializedBody).toBe(
      '{"idempotency_key":"cc-11111111222243338444555555555555","period_id":"per1","counted_cash":"0.00"}'
    )
    expect(window.print).not.toHaveBeenCalled()
    await act(async () => ledger.gates[0].resolve(json(closedTill(tillA))))
    expect(await screen.findByText("Till closed")).toBeVisible()
    expect(screen.getByText("Counted").parentElement).toHaveTextContent(
      "QAR 0.00"
    )
    expect(screen.getByRole("button", { name: "Print" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Done" })).toBeVisible()
    expect(toasts.success).toHaveBeenCalledWith("Till closed.")
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(window.print).toHaveBeenCalledTimes(1)
    randomUUID.mockRestore()
  })

  it("shows the open form after the last till closes or is removed", async () => {
    let ledger = stubTillLifecycle([tillA])
    const onTaskClosed = vi.fn()
    const user = userEvent.setup()
    const first = renderMoney("cash-shift", { open: true, onTaskClosed })
    await fillTill(user, "cash-shift", "0")
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    ledger.sessions = [closedTill(tillA)]
    await act(async () => ledger.gates[0].resolve(json(closedTill(tillA))))
    expect(await screen.findByText("Till closed")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Done" }))
    expect(onTaskClosed).toHaveBeenCalledTimes(1)
    await reopen(first.rerenderMoney, onTaskClosed)
    expect(
      await screen.findByRole("heading", { name: "Open till" })
    ).toBeVisible()
    expect(screen.queryByLabelText(tillLabel)).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Open till" })).toBeEnabled()
    expect(ledger.posts).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: "Open till" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    expect(ledger.posts[1].path).toBe("/api/cash-sessions")
    expect(ledger.posts[1].body).toEqual({ opening_cash: "0.00" })
    ledger.sessions = [closedTill(tillA), tillB]
    await act(async () => ledger.gates[1].resolve(json(tillB)))
    expect(await screen.findByText("Till opened")).toBeVisible()
    expect(toasts.success).toHaveBeenCalledWith("Till opened.")
    await user.click(screen.getByRole("button", { name: "Done" }))
    expect(onTaskClosed).toHaveBeenCalledTimes(2)
    await reopen(first.rerenderMoney, onTaskClosed)
    await waitFor(() => expect(chosenTill()).toBe("till-b"))
    expect(screen.getByLabelText("Counted cash")).toHaveValue("")
    first.unmount()

    // The last till is removed elsewhere while staff are closing it.
    ledger = stubTillLifecycle([tillA])
    const { queryClient } = renderMoney("cash-shift")
    await fillTill(user, "cash-shift", "12.34")
    ledger.sessions = []
    await refreshTills(queryClient)
    expect(
      await screen.findByRole("heading", { name: "Open till" })
    ).toBeVisible()
    expect(screen.queryByLabelText(tillLabel)).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Open till" })).toBeEnabled()
    expect(ledger.posts).toEqual([])
    ledger.sessions = [tillB]
    await refreshTills(queryClient)
    await screen.findByLabelText(tillLabel)
    expect(chosenTill()).toBe("")
    expect(
      screen.getByRole("button", { name: "Close and print" })
    ).toBeDisabled()
    expect(reconciliationReads(ledger)).not.toContain(
      "/api/cash-sessions/till-b/reconciliation"
    )
  })

  it("opens and counts a till at the shop currency's minor units", async () => {
    setShopLocation({
      country_code: "JP",
      time_zone: "Asia/Tokyo",
      base_currency: "JPY",
      money_scale: 0,
    })
    const ledger = stubTillLifecycle([])
    const user = userEvent.setup()
    const first = renderMoney("cash-shift")
    expect(await screen.findByLabelText("Starting cash")).toHaveValue("0")
    const open = screen.getByRole("button", { name: "Open till" })
    expect(open).toBeEnabled()
    await user.click(open)
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({ opening_cash: "0" })
    first.unmount()

    setShopLocation({
      country_code: "KW",
      time_zone: "Asia/Kuwait",
      base_currency: "KWD",
      money_scale: 3,
    })
    stubTillLifecycle([tillA])
    const kuwait = renderMoney("cash-shift")
    await waitFor(() => expect(chosenTill()).toBe("till-a"))
    await user.click(
      screen.getByRole("button", { name: "Count notes and coins" })
    )
    await user.type(screen.getByLabelText("KWD 0.005"), "3")
    expect(screen.getByLabelText("Counted cash")).toHaveValue("0.015")
    kuwait.unmount()

    // A currency without a notes list keeps only the counted total.
    setShopLocation({
      country_code: "CH",
      time_zone: "Europe/Zurich",
      base_currency: "CHF",
      money_scale: 2,
    })
    stubTillLifecycle([tillA])
    renderMoney("cash-shift")
    await waitFor(() => expect(chosenTill()).toBe(tillA.id))
    expect(screen.getByLabelText("Counted cash")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Count notes and coins" })
    ).not.toBeInTheDocument()
  })

  it("clears a rejection on reopen, then permits correction and explicit replacement", async () => {
    const ledger = stubTillLifecycle([tillA])
    const onTaskClosed = vi.fn()
    const user = userEvent.setup()
    const { rerenderMoney, queryClient } = renderMoney("cash-shift", {
      open: true,
      onTaskClosed,
    })
    await fillTill(user, "cash-shift")
    await dispatchTill(user, "cash-shift")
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
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    await confirmDiscard(user)
    expect(onTaskClosed).toHaveBeenCalledTimes(1)
    await reopen(rerenderMoney, onTaskClosed)
    await screen.findByLabelText(tillLabel)
    expect(chosenTill()).toBe("till-a")
    expect(screen.queryByText("Till action not done")).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Previous cash action rejected/)
    ).not.toBeInTheDocument()
    expect(ledger.posts).toHaveLength(1)

    // A recognized rejection lets staff correct the count and choose B.
    ledger.sessions = [tillA, tillB]
    await refreshTills(queryClient)
    await fillTill(user, "cash-shift")
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    await act(async () =>
      ledger.gates[1].resolve(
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
    expect(screen.getByLabelText(tillLabel)).toBeEnabled()
    expect(screen.getByLabelText("Counted cash")).toBeEnabled()
    await selectTill(user, tillB.id)
    await user.clear(screen.getByLabelText("Counted cash"))
    await user.type(screen.getByLabelText("Counted cash"), "12.02")
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(3))
    expect(ledger.posts[2].path).toBe("/api/cash-sessions/till-b/close")
    expect(ledger.posts[2].body.idempotency_key).toBe(
      ledger.posts[1].body.idempotency_key
    )
    expect(ledger.posts[2].body).toMatchObject({ counted_cash: "12.02" })
    await act(async () => ledger.gates[2].resolve(json(closedTill(tillB))))
    expect(await screen.findByText("Till closed")).toBeVisible()
  })

  it("gates movement on positive exact money and retries the same command with its reason", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-movement")
    await waitFor(() => expect(chosenTill()).toBe("till-a"))
    await periodSettled()
    for (const amount of ["0", "-0.01", "1.001", "1e2", "invalid"]) {
      fireEvent.change(screen.getByLabelText("Amount"), {
        target: { value: amount },
      })
      expect(
        screen.getByRole("button", { name: "Save deposit or withdrawal" })
      ).toBeDisabled()
    }
    // A large decimal is kept exact, without Number rounding.
    fireEvent.change(screen.getByLabelText("Amount"), {
      target: { value: "9007199254740993.01" },
    })
    await user.click(screen.getByRole("button", { name: "Take to the bank" }))
    await user.type(screen.getByLabelText("Note"), "Bank drop")
    await dispatchTill(user, "cash-movement")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "per1",
      kind: "out",
      amount: "9007199254740993.01",
      memo: "Bank drop",
    })
    await act(async () =>
      ledger.gates[0].reject(new TypeError("Response lost after dispatch"))
    )
    expect(
      await screen.findByText("We couldn’t confirm the till action")
    ).toBeVisible()
    expect(screen.getByLabelText("Note")).toHaveValue("Bank drop")
    expect(screen.getByLabelText("Note")).toBeDisabled()
    await user.click(
      screen.getByRole("button", { name: "Save deposit or withdrawal" })
    )
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    expect(ledger.posts[1]).toEqual(ledger.posts[0])
    await act(async () =>
      ledger.gates[1].resolve(json(postedMovement("movement-exact")))
    )
    await expectMovementSaved()
  })

  it("synchronously claims one close dispatch and locks pending edits, target and dismissal", async () => {
    const ledger = stubTillLifecycle()
    const user = userEvent.setup()
    const { queryClient } = renderMoney("cash-shift")
    await fillTill(user, "cash-shift")
    const postButton = screen.getByRole("button", { name: "Close and print" })
    await waitFor(() => expect(postButton).toBeEnabled())
    act(() => {
      fireEvent.click(postButton)
      fireEvent.click(postButton)
    })
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    ledger.sessions = [closedTill(tillA), tillB]
    await refreshTills(queryClient)
    expect(chosenTill()).toBe("till-a")
    expectTillFrozen("cash-shift")
    // The locked field cannot open, so a different till cannot be chosen.
    await user.click(screen.getByLabelText(tillLabel))
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Counted cash"), {
      target: { value: "999" },
    })
    await attemptDismissal(user, "cash-shift")
    expect(chosenTill()).toBe("till-a")
    expectDraftAmount("cash-shift", "10.01")
    expect(ledger.posts).toHaveLength(1)
    await act(async () =>
      ledger.gates[0].resolve(
        json({ error: { code: "conflict", message: "Review count" } }, 409)
      )
    )
    expect(await screen.findByText("Till action not done")).toBeVisible()
  })

  it("keeps an unknown movement exact retry after later 400/409 and disappearance of A", async () => {
    const ledger = stubTillLifecycle()
    const user = userEvent.setup()
    const { queryClient } = renderMoney("cash-movement")
    await fillTill(user, "cash-movement", "25.1")
    await dispatchTill(user, "cash-movement")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    await act(async () =>
      ledger.gates[0].reject(new TypeError("Response lost after dispatch"))
    )
    expect(
      await screen.findByText("We couldn’t confirm the till action")
    ).toBeVisible()
    expectTillFrozen("cash-movement")
    await attemptDismissal(user, "cash-movement")
    expect(ledger.posts).toHaveLength(1)
    ledger.sessions = [tillB]
    await refreshTills(queryClient)
    expect(chosenTill()).toBe("till-a")
    expectDraftAmount("cash-movement", "25.1")
    // The locked field cannot open, so a different till cannot be chosen.
    await user.click(screen.getByLabelText(tillLabel))
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Amount"), {
      target: { value: "999" },
    })
    expect(chosenTill()).toBe("till-a")
    expectDraftAmount("cash-movement", "25.1")
    for (const [status, code] of [
      [400, "validation_failed"],
      [409, "conflict"],
    ] as const) {
      await user.click(
        screen.getByRole("button", { name: "Save deposit or withdrawal" })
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
      expect(screen.queryByText("Till action not done")).not.toBeInTheDocument()
      expectTillFrozen("cash-movement")
      await attemptDismissal(user, "cash-movement")
      expect(ledger.posts).toHaveLength(postIndex + 1)
    }
    await user.click(
      screen.getByRole("button", { name: "Save deposit or withdrawal" })
    )
    expect(ledger.posts[3]).toEqual(ledger.posts[0])
    expect(ledger.posts[0].body).toMatchObject({
      period_id: "per1",
      kind: "in",
      amount: "25.10",
    })
    await act(async () =>
      ledger.gates[3].resolve(json(postedMovement("movement-recovered")))
    )
    await expectMovementSaved()
    expect(reconciliationReads(ledger)).not.toContain(
      "/api/cash-sessions/till-b/reconciliation"
    )
  })

  it("keeps a wrong-session or invalid close response unknown and retries the original close", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    const { queryClient } = renderMoney("cash-shift")
    await fillTill(user, "cash-shift", "0")
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    const uncertainResponses = [
      closedTill(tillB),
      {
        ...closedTill(tillA),
        expected_cash: "100",
        counted_cash: null,
        variance_amount: "not-money",
      },
    ]
    for (const [index, response] of uncertainResponses.entries()) {
      await act(async () => ledger.gates[index].resolve(json(response)))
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
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      expectTillFrozen("cash-shift")
      expect(chosenTill()).toBe("till-a")
      await attemptDismissal(user, "cash-shift")
      if (index === 0) {
        ledger.sessions = [closedTill(tillA), tillB]
        await refreshTills(queryClient)
      }
      await user.click(screen.getByRole("button", { name: "Close and print" }))
      await waitFor(() => expect(ledger.posts).toHaveLength(index + 2))
      expect(ledger.posts[index + 1]).toEqual(ledger.posts[0])
      expect(ledger.posts[index + 1].serializedBody).toBe(
        ledger.posts[0].serializedBody
      )
    }
    expect(window.print).not.toHaveBeenCalled()
    await act(async () => ledger.gates[2].resolve(json(closedTill(tillA))))
    expect(await screen.findByText("Till closed")).toBeVisible()
    expect(screen.getByRole("button", { name: "Print" })).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "New sale" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Done" })).toBeVisible()
    expect(window.print).toHaveBeenCalledTimes(1)
  })

  it("asks before leaving an edited opening float or typed count and starts clean after discard", async () => {
    const ledger = stubTillLifecycle([])
    const onTaskClosed = vi.fn()
    const user = userEvent.setup()
    const { rerenderMoney, unmount } = renderMoney("cash-shift", {
      open: true,
      onTaskClosed,
    })
    expect(await screen.findByLabelText("Starting cash")).toHaveValue("0.00")
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(onTaskClosed).toHaveBeenCalledTimes(1)
    await reopen(rerenderMoney, onTaskClosed)
    fireEvent.change(await screen.findByLabelText("Starting cash"), {
      target: { value: "15.00" },
    })
    await user.click(screen.getByRole("button", { name: "Close" }))
    const openingDialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    await user.click(
      within(openingDialog).getByRole("button", { name: "Keep editing" })
    )
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Starting cash")).toHaveValue("15.00")
    await confirmDiscard(user)
    expect(onTaskClosed).toHaveBeenCalledTimes(2)
    await reopen(rerenderMoney, onTaskClosed)
    expect(await screen.findByLabelText("Starting cash")).toHaveValue("0.00")
    expect(ledger.posts).toEqual([])

    unmount()

    // With a till open, a typed count is guarded the same way.
    stubTillLifecycle([tillA])
    const counting = renderMoney("cash-shift", { open: true, onTaskClosed })
    await waitFor(() => expect(chosenTill()).toBe("till-a"))
    await user.type(screen.getByLabelText("Counted cash"), "12.30")
    await user.click(screen.getByRole("button", { name: "Close" }))
    const countDialog = await screen.findByRole("alertdialog", {
      name: "Discard unsaved changes?",
    })
    await user.click(
      within(countDialog).getByRole("button", { name: "Keep editing" })
    )
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Counted cash")).toHaveValue("12.30")
    await confirmDiscard(user)
    expect(onTaskClosed).toHaveBeenCalledTimes(3)
    await reopen(counting.rerenderMoney, onTaskClosed)
    expect(await screen.findByLabelText("Counted cash")).toHaveValue("")
  })

  it("retires a late business-A movement success without unlocking business-B pending work", async () => {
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
    await waitFor(() => expect(chosenTill()).toBe("till-b"))
    expect(screen.getByLabelText("Amount")).toHaveValue("")
    // Business B picks its own only open period afresh.
    await periodSettled()
    const clientB = activeClient
    expect(clientB).not.toBe(clientA)
    await user.type(screen.getByLabelText("Amount"), "22.02")
    await dispatchTill(user, "cash-movement")
    await waitFor(() => expect(ledger.posts).toHaveLength(2))
    await act(async () =>
      ledger.gates[0].resolve(json(postedMovement("movement-retired-a")))
    )
    expectTillFrozen("cash-movement")
    await attemptDismissal(user, "cash-movement")
    expect(ledger.posts).toHaveLength(2)
    expect(chosenTill()).toBe("till-b")
    expect(screen.getByLabelText("Amount")).toHaveValue("22.02")
    expect(toasts.success).not.toHaveBeenCalled()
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
    await expectMovementSaved()
    expect(toasts.success).toHaveBeenCalledTimes(1)
  })
})
