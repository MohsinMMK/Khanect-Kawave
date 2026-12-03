import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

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

afterEach(() => {
  vi.unstubAllGlobals()
  restoreViewport()
  sessionRuntime.adopt(null, true)
})

describe("Money prerequisite recovery", () => {
  // Diagnostic-local foundation: exact copy of the existing u1/accountant
  // auth mock user (no current business, so actual legacy-public scope).
  // Legacy renderMoney/afterEach defaults are unchanged; teardown adopts null.
  const diagnosticAccountant = {
    id: "u1",
    username: "books",
    role: "accountant" as const,
  }

  function adoptDiagnosticAccountant() {
    act(() => sessionRuntime.adopt(diagnosticAccountant, true))
    const snapshot = sessionRuntime.getSnapshot()
    expect(snapshot.user).toEqual(diagnosticAccountant)
    expect(snapshot.user?.id).toBe("u1")
    expect(snapshot.user?.role).toBe("accountant")
    expect(snapshot.phase).toBe("active")
  }

  type AuditedRequest = { method: string; path: string; query: string }

  // Every request tuple is normalized and audited BEFORE fixture dispatch.
  // Tuples outside the exact allowlist are recorded as violations and served
  // a harmless 404; the final ledger assertion then fails observably instead
  // of swallowing the mismatch into a query error.
  function createRequestLedger(
    routes: Record<string, () => Response | Promise<Response>>,
    allowed: AuditedRequest[]
  ) {
    const audited: AuditedRequest[] = []
    const violations: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const parsed = new URL(String(input), "http://localhost")
        const tuple = {
          method: (init?.method ?? "GET").toUpperCase(),
          path: parsed.pathname,
          query: parsed.search,
        }
        audited.push(tuple)
        const permitted = allowed.some(
          (entry) =>
            entry.method === tuple.method &&
            entry.path === tuple.path &&
            entry.query === tuple.query
        )
        if (!permitted) {
          violations.push(`${tuple.method} ${tuple.path}${tuple.query}`)
          return json(
            {
              error: { code: "not_found", message: "unexpected Money request" },
            },
            404
          )
        }
        return routes[tuple.path]()
      })
    )
    return { audited, violations }
  }

  function expectCleanLedger(audited: AuditedRequest[], violations: string[]) {
    expect(violations).toEqual([])
    expect(audited.length).toBeGreaterThan(0)
    expect(audited.every((request) => request.method === "GET")).toBe(true)
  }

  // Installed select primitive is Base UI, not Radix: prove the chooser is
  // really open (expanded trigger plus associated visible listbox) and scope
  // the zero-option assertion to that listbox, then close with real Escape.
  async function expectEmptyOpenChooser(
    user: ReturnType<typeof userEvent.setup>,
    name: string,
    placeholder: string
  ) {
    const trigger = () => screen.getByRole("combobox", { name })
    expect(trigger()).toHaveTextContent(placeholder)
    await user.click(trigger())
    await waitFor(() => {
      expect(trigger()).toHaveAttribute("aria-expanded", "true")
      const controls = trigger().getAttribute("aria-controls") ?? ""
      expect(controls).not.toBe("")
      const listbox = document.getElementById(controls)
      expect(listbox).not.toBeNull()
      expect(listbox).toBeVisible()
      expect(listbox?.getAttribute("role")).toBe("listbox")
      expect(
        within(listbox as HTMLElement).queryByRole("option")
      ).not.toBeInTheDocument()
    })
    await user.keyboard("{Escape}")
    await waitFor(() => {
      expect(trigger()).toHaveAttribute("aria-expanded", "false")
      expect(trigger()).toHaveTextContent(placeholder)
    })
  }

  /** Picks one option from a proven-open Base UI chooser. */
  async function chooseFromOpenChooser(
    user: ReturnType<typeof userEvent.setup>,
    name: string,
    option: string | RegExp
  ) {
    await user.click(screen.getByRole("combobox", { name }))
    const found = await waitFor(() => {
      const trigger = screen.getByRole("combobox", { name })
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      const controls = trigger.getAttribute("aria-controls") ?? ""
      expect(controls).not.toBe("")
      const listbox = document.getElementById(controls)
      expect(listbox).not.toBeNull()
      expect(listbox).toBeVisible()
      expect(listbox?.getAttribute("role")).toBe("listbox")
      const match = within(listbox as HTMLElement).getByRole("option", {
        name: option,
      })
      expect(match).toBeVisible()
      return match
    })
    await user.click(found)
  }

  /** Opens the hosted payment sheet; the single open period is automatic. */
  async function openCustomerPayment() {
    const user = userEvent.setup()
    const rendered = renderMoney("customer-payment")
    expect(
      await screen.findByRole("dialog", { name: "Take customer payment" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.queryByRole("combobox", { name: "Accounting period" })
      ).not.toBeInTheDocument()
    )
    return { user, queryClient: rendered.queryClient }
  }

  const customerTrigger = () =>
    screen.getByRole("combobox", { name: "Customer" })
  const documentTrigger = () =>
    screen.getByRole("combobox", { name: "Unpaid invoice or purchase" })

  const januaryPeriod = [
    {
      id: "per1",
      name: "January",
      starts_on: "2026-01-01",
      ends_on: "2026-01-31",
    },
  ]

  function prerequisiteLedger(
    partyResponse: () => Response | Promise<Response>,
    documentResponse: () => Response | Promise<Response>
  ) {
    return createRequestLedger(
      {
        "/api/transaction-date": () =>
          json(foundationDateReadiness("2026-01-15")),
        // The payment task reads the shop's switches (delivery apps).
        "/api/settings": () => json(shopSettingsFixture()),
        "/api/periods/open": () => json(januaryPeriod),
        "/api/cash-sessions": () => json([]),
        "/api/expense-categories": () => json([]),
        // A customer receipt checks for a delivery app's commission.
        "/api/sales-channels": () => json([]),
        "/api/parties": partyResponse,
        "/api/parties/cust1/open-documents": documentResponse,
      },
      [
        { method: "GET", path: "/api/transaction-date", query: "" },
        { method: "GET", path: "/api/settings", query: "" },
        { method: "GET", path: "/api/periods/open", query: "" },
        { method: "GET", path: "/api/cash-sessions", query: "" },
        {
          method: "GET",
          path: "/api/expense-categories",
          query: "?include_inactive=true",
        },
        { method: "GET", path: "/api/sales-channels", query: "" },
        { method: "GET", path: "/api/parties", query: "" },
        {
          method: "GET",
          path: "/api/parties/cust1/open-documents",
          query: "?entry_kind=receivable",
        },
      ]
    )
  }

  const recoveredCustomer = {
    id: "cust1",
    display_name: "QA Customer",
    is_customer: true,
    is_supplier: false,
    notes: "",
    is_active: true,
  }
  const recoveredDocument = {
    document_id: "sale-1",
    doc_number: "SI-1",
    doc_type: "sale",
    entry_kind: "receivable",
    open_amount: "550.00",
  }
  const failure = () =>
    json({ error: { code: "internal", message: "write failed" } }, 500)

  it("recovers initial parties through targeted GET retry without replacing the task", async () => {
    // Actual hosted task, complete GET tuple audit; no financial dispatch.
    let partiesRecovered = false
    adoptDiagnosticAccountant()
    const partiesKey = businessQueryKey(["parties"])
    const dateKey = businessQueryKey(["transaction-date"])
    const openPeriodsKey = businessQueryKey(["periods", "open"])
    for (const key of [partiesKey, dateKey, openPeriodsKey]) {
      expect(key.slice(0, 4)).toEqual([
        "business",
        "legacy-public",
        "u1",
        "session",
      ])
    }
    const { audited, violations } = prerequisiteLedger(
      () => (partiesRecovered ? json([recoveredCustomer]) : failure()),
      () => json([])
    )
    const { user, queryClient } = await openCustomerPayment()

    // Failed prerequisite request plus its active query identity; the date
    // and period foundation succeeds beside it.
    await waitFor(() => {
      expect(
        audited.filter(
          (request) =>
            request.method === "GET" &&
            request.path === "/api/parties" &&
            request.query === ""
        ).length
      ).toBeGreaterThan(0)
      expect(queryClient.getQueryState(partiesKey)?.status).toBe("error")
      expect(queryClient.getQueryState(dateKey)?.status).toBe("success")
      expect(queryClient.getQueryState(openPeriodsKey)?.status).toBe("success")
    })

    // Failure is not an empty-result verdict. Saving is refused locally and
    // targeted recovery is explicit.
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(screen.getByText("Enter a payment above zero.")).toBeInTheDocument()
    expect(
      screen.getByText("Customers could not be loaded")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Retry customers" })
    ).toBeEnabled()
    expect(
      screen.queryByText("No active customers available.")
    ).not.toBeInTheDocument()

    // Initial failed parties have no options in a proven-open chooser.
    await expectEmptyOpenChooser(user, "Customer", "Choose customer")

    // Recovery contrast: refetching date and period foundation leaves the
    // party prerequisite failing. Status alone cannot prove completion
    // (cached success persists while refetching), so both queries must show
    // a new data update at idle.
    const auditedBeforeRefresh = audited.length
    const dateUpdatesBefore =
      queryClient.getQueryState(dateKey)?.dataUpdateCount ?? 0
    const periodsUpdatesBefore =
      queryClient.getQueryState(openPeriodsKey)?.dataUpdateCount ?? 0
    await act(async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: dateKey, exact: true }),
        queryClient.invalidateQueries({
          queryKey: openPeriodsKey,
          exact: true,
        }),
      ])
    })
    await waitFor(() => {
      const refetched = audited.slice(auditedBeforeRefresh)
      expect(
        refetched.some(
          (request) =>
            request.method === "GET" &&
            request.path === "/api/transaction-date" &&
            request.query === ""
        )
      ).toBe(true)
      expect(
        refetched.some(
          (request) =>
            request.method === "GET" &&
            request.path === "/api/periods/open" &&
            request.query === ""
        )
      ).toBe(true)
      const dateState = queryClient.getQueryState(dateKey)
      const periodsState = queryClient.getQueryState(openPeriodsKey)
      expect(dateState?.status).toBe("success")
      expect(periodsState?.status).toBe("success")
      expect(dateState?.fetchStatus).toBe("idle")
      expect(periodsState?.fetchStatus).toBe("idle")
      expect(dateState?.dataUpdateCount).toBeGreaterThan(dateUpdatesBefore)
      expect(periodsState?.dataUpdateCount).toBeGreaterThan(
        periodsUpdatesBefore
      )
    })
    expect(queryClient.getQueryState(partiesKey)?.status).toBe("error")
    await expectEmptyOpenChooser(user, "Customer", "Choose customer")

    const partyUpdatesBefore =
      queryClient.getQueryState(partiesKey)?.dataUpdateCount ?? 0
    const retryStart = audited.length
    partiesRecovered = true
    await user.click(screen.getByRole("button", { name: "Retry customers" }))
    await waitFor(() => {
      const state = queryClient.getQueryState(partiesKey)
      expect(state?.status).toBe("success")
      expect(state?.fetchStatus).toBe("idle")
      expect(state?.dataUpdateCount).toBeGreaterThan(partyUpdatesBefore)
    })
    expect(audited.slice(retryStart)).toEqual([
      { method: "GET", path: "/api/parties", query: "" },
    ])
    // Same task: the date is untouched and the period is still automatic.
    expect(screen.getByText("Today")).toBeInTheDocument()
    expect(
      screen.queryByRole("combobox", { name: "Accounting period" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Choose a customer.")).toBeInTheDocument()
    await chooseFromOpenChooser(user, "Customer", "QA Customer")
    expect(customerTrigger()).toHaveTextContent("QA Customer")
    expect(screen.queryByText("Choose a customer.")).not.toBeInTheDocument()

    await waitFor(() =>
      expect(
        queryClient.getQueryState(
          businessQueryKey(["parties", "cust1", "open-documents", "receivable"])
        )?.fetchStatus
      ).toBe("idle")
    )
    // Complete zero-mutation ledger: every tuple exact, none violated.
    expectCleanLedger(audited, violations)
  })

  it("recovers selected-party outstanding documents and keeps party, tender and allocation across failed refetches", async () => {
    let documentsFail = true
    let partiesFail = false
    adoptDiagnosticAccountant()
    const partiesKey = businessQueryKey(["parties"])
    const openDocsKey = businessQueryKey([
      "parties",
      "cust1",
      "open-documents",
      "receivable",
    ])
    for (const key of [partiesKey, openDocsKey]) {
      expect(key.slice(0, 4)).toEqual([
        "business",
        "legacy-public",
        "u1",
        "session",
      ])
    }
    const { audited, violations } = prerequisiteLedger(
      () => (partiesFail ? failure() : json([recoveredCustomer])),
      () => (documentsFail ? failure() : json([recoveredDocument]))
    )
    const { user, queryClient } = await openCustomerPayment()

    // Select the known active customer through the real chooser.
    await chooseFromOpenChooser(user, "Customer", "QA Customer")
    expect(customerTrigger()).toHaveTextContent("QA Customer")

    // Scoped allocation fetch fails under its exact query identity.
    // Disabled empty-party observers share the cache, so lookup uses the
    // exact cust1 key instead of the first open-documents match.
    await waitFor(() => {
      expect(
        audited.some(
          (request) =>
            request.method === "GET" &&
            request.path === "/api/parties/cust1/open-documents" &&
            request.query === "?entry_kind=receivable"
        )
      ).toBe(true)
      expect(queryClient.getQueryState(partiesKey)?.status).toBe("success")
      expect(queryClient.getQueryState(openDocsKey)?.status).toBe("error")
    })
    const cachedOpenDocs = queryClient
      .getQueryCache()
      .find({ queryKey: openDocsKey })
    expect(cachedOpenDocs?.queryKey).toEqual(openDocsKey)
    expect(cachedOpenDocs?.state.status).toBe("error")

    // Failed fetch is not deletion. Empty chooser inspected through Base UI.
    await expectEmptyOpenChooser(
      user,
      "Unpaid invoice or purchase",
      "Not applied"
    )
    expect(
      screen.getByText("Unpaid invoices and purchases could not be loaded")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    expect(screen.queryByText("Nothing is owed here.")).not.toBeInTheDocument()

    // ALLOCATION OPTIONAL: a valid tender with nothing applied stays clean,
    // so the missing fetch is not a manufactured dead end.
    await user.type(screen.getByLabelText("Cash QAR"), "550")
    expect(await screen.findByText("QAR 550.00")).toBeInTheDocument()
    expect(screen.getByLabelText("Amount to apply")).not.toHaveAttribute(
      "aria-invalid",
      "true"
    )

    const updatesBefore =
      queryClient.getQueryState(openDocsKey)?.dataUpdateCount ?? 0
    const retryStart = audited.length
    documentsFail = false
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => {
      const state = queryClient.getQueryState(openDocsKey)
      expect(state?.status).toBe("success")
      expect(state?.fetchStatus).toBe("idle")
      expect(state?.dataUpdateCount).toBeGreaterThan(updatesBefore)
    })
    expect(audited.slice(retryStart)).toEqual([
      {
        method: "GET",
        path: "/api/parties/cust1/open-documents",
        query: "?entry_kind=receivable",
      },
    ])
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("550")
    await chooseFromOpenChooser(
      user,
      "Unpaid invoice or purchase",
      /SI-1 · still owed 550\.00/
    )
    expect(documentTrigger()).toHaveTextContent("SI-1 · still owed 550.00")
    expect(screen.getByLabelText("Amount to apply")).toHaveValue("550.00")
    expect(
      screen.getByText("QAR 550.00 · QAR 550.00 to SI-1")
    ).toBeInTheDocument()

    // Selected party and current task identity retained; zero mutations.
    expect(
      screen.getByRole("dialog", { name: "Take customer payment" })
    ).toBeInTheDocument()
    expect(customerTrigger()).toHaveTextContent("QA Customer")

    // A later failed refetch of both lists keeps every choice and amount.
    await user.clear(screen.getByLabelText("Amount to apply"))
    await user.type(screen.getByLabelText("Amount to apply"), "5.01")
    partiesFail = true
    documentsFail = true
    await act(async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: partiesKey, exact: true }),
        queryClient.invalidateQueries({ queryKey: openDocsKey, exact: true }),
      ])
    })
    await waitFor(() => {
      expect(queryClient.getQueryState(partiesKey)?.status).toBe("error")
      expect(queryClient.getQueryState(partiesKey)?.fetchStatus).toBe("idle")
      expect(queryClient.getQueryState(openDocsKey)?.status).toBe("error")
      expect(queryClient.getQueryState(openDocsKey)?.fetchStatus).toBe("idle")
      expect(
        screen.getByText("Unpaid invoices and purchases could not be loaded")
      ).toBeVisible()
      expect(screen.getByText("Customers could not be loaded")).toBeVisible()
      expect(
        screen.queryByText(
          "That invoice or purchase is no longer available. Choose another one."
        )
      ).not.toBeInTheDocument()
      expect(customerTrigger()).toHaveTextContent("QA Customer")
      expect(documentTrigger()).toHaveTextContent("SI-1 · still owed 550.00")
      expect(screen.getByLabelText("Amount to apply")).toHaveValue("5.01")
      expect(screen.getByLabelText("Cash QAR")).toHaveValue("550")
    })
    partiesFail = false
    documentsFail = false
    const docsRetryStart = audited.length
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(queryClient.getQueryState(openDocsKey)?.status).toBe("success")
    )
    expect(audited.slice(docsRetryStart)).toEqual([
      {
        method: "GET",
        path: "/api/parties/cust1/open-documents",
        query: "?entry_kind=receivable",
      },
    ])
    const partyRetryStart = audited.length
    await user.click(screen.getByRole("button", { name: "Retry customers" }))
    await waitFor(() =>
      expect(queryClient.getQueryState(partiesKey)?.status).toBe("success")
    )
    expect(audited.slice(partyRetryStart)).toEqual([
      { method: "GET", path: "/api/parties", query: "" },
    ])
    expect(customerTrigger()).toHaveTextContent("QA Customer")
    expect(screen.getByLabelText("Amount to apply")).toHaveValue("5.01")
    expect(
      screen.getByText("QAR 550.00 · QAR 5.01 to SI-1")
    ).toBeInTheDocument()
    expectCleanLedger(audited, violations)
  })

  it("distinguishes pending outstanding documents from a successful empty result without losing the tender", async () => {
    adoptDiagnosticAccountant()
    const gate = deferred<Response>()
    const { audited, violations } = prerequisiteLedger(
      () => json([recoveredCustomer]),
      () => gate.promise
    )
    const { user, queryClient } = await openCustomerPayment()
    await chooseFromOpenChooser(user, "Customer", "QA Customer")
    await user.type(screen.getByLabelText("Card terminal QAR"), "10.01")
    await user.type(screen.getByLabelText("Terminal reference"), "T-KEEP")
    expect(
      screen.getByText("Loading unpaid invoices and purchases…")
    ).toBeInTheDocument()
    expect(screen.queryByText("Nothing is owed here.")).not.toBeInTheDocument()
    await act(async () => {
      gate.resolve(json([]))
    })
    const key = businessQueryKey([
      "parties",
      "cust1",
      "open-documents",
      "receivable",
    ])
    await waitFor(() => {
      expect(queryClient.getQueryState(key)?.status).toBe("success")
      expect(queryClient.getQueryState(key)?.fetchStatus).toBe("idle")
    })
    expect(screen.getByText("Nothing is owed here.")).toBeInTheDocument()
    await expectEmptyOpenChooser(
      user,
      "Unpaid invoice or purchase",
      "Not applied"
    )
    expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("10.01")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("T-KEEP")
    expect(screen.getByText("QAR 10.01")).toBeInTheDocument()
    expectCleanLedger(audited, violations)
  })
})
