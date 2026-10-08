import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import { QueryClient } from "@tanstack/react-query"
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
  const tillLabel = "Till for reconciliation and cash actions"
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
            correction_policy: "Investigate source documents first.",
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
    return task === "cash-movement" ? "Post movement" : "Close till"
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
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
  }
  async function fillTill(
    user: ReturnType<typeof userEvent.setup>,
    task: TillTask,
    amount = "10.01"
  ) {
    await selectTill(user)
    await user.type(screen.getByLabelText(amountLabel(task)), amount)
    await chooseTillPeriod(user)
  }
  async function refreshTills(queryClient: QueryClient) {
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: businessQueryKey(["cash-sessions"]),
        exact: true,
      })
    })
  }
  async function dispatchTill(
    user: ReturnType<typeof userEvent.setup>,
    task: TillTask,
    sessionId = tillA.id
  ) {
    await user.click(screen.getByRole("button", { name: postLabel(task) }))
    if (task === "cash-shift") {
      const dialog = await screen.findByRole("alertdialog", {
        name: `Close till ${sessionId}?`,
      })
      await user.click(
        within(dialog).getByRole("button", { name: "Close till" })
      )
    }
  }
  function expectTillFrozen(task: TillTask) {
    expect(screen.getByLabelText(tillLabel)).toBeDisabled()
    expect(screen.getByLabelText(amountLabel(task))).toBeDisabled()
    expect(screen.getByLabelText("Period")).toBeDisabled()
    if (task === "cash-movement")
      expect(
        screen.queryByRole("button", { name: "Close" })
      ).not.toBeInTheDocument()
    else {
      expect(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Cancel",
        })
      ).toBeDisabled()
      expect(
        screen.getByRole("button", {
          name: "Back to money actions",
          hidden: true,
        })
      ).toBeDisabled()
    }
  }
  async function attemptMovementDismissal(
    user: ReturnType<typeof userEvent.setup>
  ) {
    const task = screen.getByRole("dialog", { name: "Cash movement" })
    await user.keyboard("{Escape}")
    const overlay = document.querySelector<HTMLElement>(
      '[data-slot="sheet-overlay"]'
    )
    if (!overlay) throw new Error("Cash movement sheet overlay is unavailable.")
    await user.click(overlay)
    expect(screen.getByRole("dialog", { name: "Cash movement" })).toBe(task)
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
        within(selector).getByRole("option", {
          name: /Staff staff-a · Till till-a/,
        })
      ).toHaveTextContent(`Opened ${tillA.opened_at}`)
      expect(
        within(selector).getByRole("option", {
          name: /Staff staff-b · Till till-b/,
        })
      ).toHaveTextContent(`Opened ${tillB.opened_at}`)
      await user.type(screen.getByLabelText(amountLabel(task)), "10.01")
      await chooseTillPeriod(user)
      const action = screen.getByRole("button", {
        name: postLabel(task),
      })
      expect(action).toBeDisabled()
      fireEvent.click(action)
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
      expect(screen.getByLabelText(amountLabel(task))).toHaveValue("10.01")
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
      expect(await screen.findByText("Till action rejected")).toBeVisible()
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
          screen.getByText(/Choose the till to reconcile, move cash or close/)
        ).toBeVisible()
      })
      expect(screen.getByLabelText(amountLabel(task))).toHaveValue("123.45")
      expect(screen.getByLabelText("Period")).toHaveTextContent("January")
      expect(
        screen.getByRole("button", { name: postLabel(task) })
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
      expect(screen.getByLabelText(amountLabel(task))).toHaveValue("123.45")
      expect(
        screen.getByRole("button", { name: postLabel(task) })
      ).toBeEnabled()
    }
  )

  it("retains A and the movement draft across an unavailable list and recovery", async () => {
    const ledger = stubTillLifecycle()
    const user = userEvent.setup()
    const { queryClient } = renderMoney("cash-movement")
    await fillTill(user, "cash-movement", "123.45")
    ledger.failSessions = true
    await refreshTills(queryClient)
    expect(await screen.findByText(/Till list unavailable/)).toBeVisible()
    expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    expect(screen.getByLabelText(tillLabel)).toBeDisabled()
    expect(ledger.posts).toEqual([])
    ledger.failSessions = false
    ledger.sessions = [tillB, tillA]
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() =>
      expect(screen.getByLabelText("Amount")).toHaveValue("123.45")
    )
    expect(screen.getByLabelText("Period")).toHaveTextContent("January")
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
    await user.click(within(failure).getByRole("button", { name: "Retry" }))
    expect(
      await screen.findByRole("heading", { name: "Daily reconciliation" })
    ).toBeVisible()
    expect(reconciliationReads(ledger)).toEqual([
      "/api/cash-sessions/till-a/reconciliation",
      "/api/cash-sessions/till-a/reconciliation",
    ])
    expect(ledger.posts).toEqual([])
  })

  it("defaults one till and requires the close period control before canonical zero count", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await waitFor(() =>
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
    )
    expect(screen.getByLabelText("Period")).toHaveAttribute(
      "id",
      "close-period"
    )
    await user.type(screen.getByLabelText("Counted cash"), "0")
    expect(screen.getByRole("button", { name: "Close till" })).toBeDisabled()
    await chooseTillPeriod(user)
    expect(screen.getByRole("button", { name: "Close till" })).toBeEnabled()
    await dispatchTill(user, "cash-shift")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "per1",
      counted_cash: "0.00",
    })
    await act(async () => ledger.gates[0].resolve(json(closedTill(tillA))))
    expect(await screen.findByText("Till closed")).toBeVisible()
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
    await user.click(
      screen.getByRole("button", { name: "Back to money actions" })
    )
    await user.click(screen.getByRole("button", { name: /^Cash shift/ }))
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
    await user.click(screen.getByRole("button", { name: "Start another" }))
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
      expect(screen.getByRole("button", { name: "Close till" })).toBeDisabled()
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
      expect(await screen.findByText("Till action rejected")).toBeVisible()
      if (task === "cash-shift") {
        await user.click(
          within(screen.getByRole("alertdialog")).getByRole("button", {
            name: "Cancel",
          })
        )
        await user.click(
          screen.getByRole("button", { name: "Back to money actions" })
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
          name: task === "cash-movement" ? /^Cash shift/ : /^Cash movement/,
        })
      )
      expect(await screen.findByLabelText(tillLabel)).toHaveValue(tillA.id)
      expect(screen.queryByText("Till action rejected")).not.toBeInTheDocument()
      expect(
        screen.queryByText(/Previous cash action rejected/)
      ).not.toBeInTheDocument()
      expect(ledger.posts).toHaveLength(1)
    }
  )

  it("shows the accounting period name in close confirmation while posting its exact ID", async () => {
    const ledger = stubTillLifecycle([tillA])
    const user = userEvent.setup()
    renderMoney("cash-shift")
    await fillTill(user, "cash-shift", "12.3")
    await user.click(screen.getByRole("button", { name: "Close till" }))
    const dialog = await screen.findByRole("alertdialog", {
      name: "Close till till-a?",
    })
    expect(within(dialog).getByText("Period").parentElement).toHaveTextContent(
      "January"
    )
    expect(within(dialog).queryByText("per1")).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Close till" }))
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toEqual({
      idempotency_key: expect.any(String),
      period_id: "per1",
      counted_cash: "12.30",
    })
    await act(async () => ledger.gates[0].resolve(json(closedTill(tillA))))
    expect(await screen.findByText("Till closed")).toBeVisible()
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
        screen.getByRole("button", { name: "Post movement" })
      ).toBeDisabled()
    }
    fireEvent.change(screen.getByLabelText("Amount"), {
      target: { value: "9007199254740993.01" },
    })
    await user.click(screen.getByRole("button", { name: "Cash out" }))
    await dispatchTill(user, "cash-movement")
    await waitFor(() => expect(ledger.posts).toHaveLength(1))
    expect(ledger.posts[0].body).toMatchObject({
      period_id: "per1",
      kind: "out",
      amount: "9007199254740993.01",
    })
    await act(async () =>
      ledger.gates[0].resolve(json(postedMovement("movement-exact")))
    )
    expect(await screen.findByText("Cash movement posted")).toBeVisible()
  })

  it.each<TillTask>(["cash-movement", "cash-shift"])(
    "%s synchronously claims one dispatch and locks pending edits, target and dismissal",
    async (task) => {
      const ledger = stubTillLifecycle()
      const user = userEvent.setup()
      const { queryClient } = renderMoney(task)
      await fillTill(user, task)
      let postButton: HTMLElement = screen.getByRole("button", {
        name: postLabel(task),
      })
      if (task === "cash-shift") {
        await user.click(postButton)
        const dialog = await screen.findByRole("alertdialog", {
          name: "Close till till-a?",
        })
        expect(screen.getByLabelText(tillLabel)).toBeDisabled()
        postButton = within(dialog).getByRole("button", { name: "Close till" })
      }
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
      fireEvent.change(screen.getByLabelText(amountLabel(task)), {
        target: { value: "999" },
      })
      if (task === "cash-movement") await attemptMovementDismissal(user)
      else await user.keyboard("{Escape}")
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
      expect(screen.getByLabelText(amountLabel(task))).toHaveValue("10.01")
      if (task === "cash-shift")
        expect(
          screen.getByRole("alertdialog", { name: "Close till till-a?" })
        ).toBeVisible()
      else
        expect(
          screen.getByRole("dialog", { name: "Cash movement" })
        ).toBeVisible()
      expect(ledger.posts).toHaveLength(1)
      await act(async () =>
        ledger.gates[0].resolve(
          json({ error: { code: "conflict", message: "Review count" } }, 409)
        )
      )
      expect(await screen.findByText("Till action rejected")).toBeVisible()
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
      expect(await screen.findByText("Till outcome unknown")).toBeVisible()
      expectTillFrozen(task)
      if (task === "cash-movement") {
        await attemptMovementDismissal(user)
        expect(ledger.posts).toHaveLength(1)
      }
      ledger.sessions = [tillB]
      await refreshTills(queryClient)
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
      expect(screen.getByLabelText(amountLabel(task))).toHaveValue("25.1")
      fireEvent.change(screen.getByLabelText(tillLabel), {
        target: { value: tillB.id },
      })
      fireEvent.change(screen.getByLabelText(amountLabel(task)), {
        target: { value: "999" },
      })
      expect(screen.getByLabelText(tillLabel)).toHaveValue(tillA.id)
      expect(screen.getByLabelText(amountLabel(task))).toHaveValue("25.1")
      for (const [status, code] of [
        [400, "validation_failed"],
        [409, "conflict"],
      ] as const) {
        const actionScope =
          task === "cash-shift"
            ? within(screen.getByRole("alertdialog"))
            : screen
        await user.click(
          actionScope.getByRole("button", {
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
        expect(await screen.findByText("Till outcome unknown")).toBeVisible()
        expect(
          screen.queryByText("Till action rejected")
        ).not.toBeInTheDocument()
        expectTillFrozen(task)
        if (task === "cash-movement") {
          await attemptMovementDismissal(user)
          expect(ledger.posts).toHaveLength(postIndex + 1)
        }
      }
      const actionScope =
        task === "cash-shift" ? within(screen.getByRole("alertdialog")) : screen
      await user.click(
        actionScope.getByRole("button", { name: postLabel(task) })
      )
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
          task === "cash-movement" ? "Cash movement posted" : "Till closed"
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
      expect(await screen.findByText("Till action rejected")).toBeVisible()
      expect(screen.queryByText("Till outcome unknown")).not.toBeInTheDocument()
      if (task === "cash-shift") {
        const dialog = screen.getByRole("alertdialog", {
          name: "Close till till-a?",
        })
        expect(
          within(dialog).getByText("Count requires review", { exact: false })
        ).toBeVisible()
        await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
      }
      expect(screen.getByLabelText(tillLabel)).toBeEnabled()
      expect(screen.getByLabelText(amountLabel(task))).toBeEnabled()
      expect(screen.getByLabelText("Period")).toBeEnabled()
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
          task === "cash-movement" ? "Cash movement posted" : "Till closed"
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
      const dialog = screen.getByRole("alertdialog", {
        name: "Close till till-a?",
      })
      expect(
        await within(dialog).findByText("Till outcome unknown")
      ).toBeVisible()
      expect(screen.queryByText("Till closed")).not.toBeInTheDocument()
      expectTillFrozen("cash-shift")
      ledger.sessions = [closedTill(tillA), tillB]
      await refreshTills(queryClient)
      await user.click(
        within(dialog).getByRole("button", { name: "Close till" })
      )
      await waitFor(() => expect(ledger.posts).toHaveLength(2))
      expect(ledger.posts[1]).toEqual(ledger.posts[0])
      await act(async () => ledger.gates[1].resolve(json(closedTill(tillA))))
      expect(await screen.findByText("Till closed")).toBeVisible()
    }
  )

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
      expect(screen.getByLabelText("Period")).toHaveTextContent("Open period")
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
      expect(screen.queryByText("Cash movement posted")).not.toBeInTheDocument()
      expect(screen.queryByText("Till action rejected")).not.toBeInTheDocument()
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
      expect(await screen.findByText("Cash movement posted")).toBeVisible()
      expect(
        screen.getByRole("link", { name: "View posted document" })
      ).toHaveAttribute("href", "/documents/movement-current-b")
    }
  )
})
