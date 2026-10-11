import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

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
    label: RegExp,
    placeholder: string
  ) {
    expect(screen.getByLabelText(label)).toHaveTextContent(placeholder)
    await user.click(screen.getByLabelText(label))
    await waitFor(() => {
      const trigger = screen.getByLabelText(label)
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      const controls = trigger.getAttribute("aria-controls") ?? ""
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
      expect(screen.getByLabelText(label)).toHaveAttribute(
        "aria-expanded",
        "false"
      )
      expect(screen.getByLabelText(label)).toHaveTextContent(placeholder)
    })
  }

  const januaryPeriod = [
    {
      id: "per1",
      name: "January",
      starts_on: "2026-01-01",
      ends_on: "2026-01-31",
    },
  ]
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
    const { audited, violations } = createRequestLedger(
      {
        "/api/transaction-date": () =>
          json(foundationDateReadiness("2026-01-15")),
        "/api/periods/open": () => json(januaryPeriod),
        "/api/cash-sessions": () => json([]),
        "/api/expense-categories": () => json([]),
        "/api/parties": () =>
          partiesRecovered
            ? json([
                {
                  id: "cust1",
                  display_name: "QA Customer",
                  is_customer: true,
                  is_supplier: false,
                  notes: "",
                  is_active: true,
                },
              ])
            : json(
                { error: { code: "internal", message: "write failed" } },
                500
              ),
        "/api/parties/cust1/open-documents": () => json([]),
      },
      [
        { method: "GET", path: "/api/transaction-date", query: "" },
        { method: "GET", path: "/api/periods/open", query: "" },
        { method: "GET", path: "/api/cash-sessions", query: "" },
        {
          method: "GET",
          path: "/api/expense-categories",
          query: "?include_inactive=true",
        },
        { method: "GET", path: "/api/parties", query: "" },
        {
          method: "GET",
          path: "/api/parties/cust1/open-documents",
          query: "?entry_kind=receivable",
        },
      ]
    )
    const user = userEvent.setup()
    const { queryClient } = renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Take customer payment/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Take customer payment" })
    ).toBeInTheDocument()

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

    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: "2026-01-15" },
    })
    // January selected first; failed parties sole remaining entry prerequisite.
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
      "January"
    )

    // Failure is not an empty-result verdict. Targeted recovery is explicit.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    })
    expect(
      screen.getByText("Choose an open period and an active customer.")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Customers could not be loaded")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Retry customers" })
    ).toBeEnabled()
    expect(
      screen.queryByText("No active customers available.")
    ).not.toBeInTheDocument()

    // Initial failed parties have no options in a proven-open
    // Base UI chooser.
    await expectEmptyOpenChooser(
      user,
      /^(Customer|Supplier)$/,
      "Choose customer"
    )

    // Real recovery contrast: exercising Refresh date rules refetches date
    // and period foundation; the party prerequisite still fails afterwards.
    // Status alone cannot prove completion (cached success persists while
    // refetching), so both queries must show a new data update at idle.
    const auditedBeforeRefresh = audited.length
    const dateUpdatesBefore =
      queryClient.getQueryState(dateKey)?.dataUpdateCount ?? 0
    const periodsUpdatesBefore =
      queryClient.getQueryState(openPeriodsKey)?.dataUpdateCount ?? 0
    await user.click(screen.getByRole("button", { name: "Refresh date rules" }))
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
    await waitFor(() => {
      expect(queryClient.getQueryState(partiesKey)?.status).toBe("error")
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    })
    await expectEmptyOpenChooser(
      user,
      /^(Customer|Supplier)$/,
      "Choose customer"
    )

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
    expect(screen.getByLabelText("Date")).toHaveValue("2026-01-15")
    expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
      "January"
    )
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    const recoveredPartyOption = await waitFor(() => {
      const trigger = screen.getByLabelText(/^(Customer|Supplier)$/)
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      const controls = trigger.getAttribute("aria-controls") ?? ""
      expect(controls).not.toBe("")
      const listbox = document.getElementById(controls)
      expect(listbox).not.toBeNull()
      expect(listbox).toBeVisible()
      expect(listbox?.getAttribute("role")).toBe("listbox")
      const option = within(listbox as HTMLElement).getByRole("option", {
        name: "QA Customer",
      })
      expect(option).toBeVisible()
      return option
    })
    await user.click(recoveredPartyOption)
    expect(screen.getByLabelText(/^(Customer|Supplier)$/)).toHaveTextContent(
      "QA Customer"
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()

    await waitFor(() =>
      expect(
        queryClient.getQueryState(
          businessQueryKey(["parties", "cust1", "open-documents", "receivable"])
        )?.fetchStatus
      ).toBe("idle")
    )
    // Complete zero-mutation ledger: every tuple exact, none violated.
    expect(
      audited.filter(
        (request) => request.method === "GET" && request.path === "/api/parties"
      ).length
    ).toBeGreaterThan(0)
    expectCleanLedger(audited, violations)
  })

  it("recovers selected-party outstanding documents while preserving optional allocation and tender", async () => {
    let documentsRecovered = false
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
    const { audited, violations } = createRequestLedger(
      {
        "/api/transaction-date": () =>
          json(foundationDateReadiness("2026-01-15")),
        "/api/periods/open": () => json(januaryPeriod),
        "/api/cash-sessions": () => json([]),
        "/api/expense-categories": () => json([]),
        "/api/parties": () =>
          json([
            {
              id: "cust1",
              display_name: "QA Customer",
              is_customer: true,
              is_supplier: false,
              notes: "",
              is_active: true,
            },
          ]),
        "/api/parties/cust1/open-documents": () =>
          documentsRecovered
            ? json([
                {
                  document_id: "sale-1",
                  doc_number: "SI-1",
                  doc_type: "sale",
                  entry_kind: "receivable",
                  open_amount: "550.00",
                },
              ])
            : json(
                { error: { code: "internal", message: "write failed" } },
                500
              ),
      },
      [
        { method: "GET", path: "/api/transaction-date", query: "" },
        { method: "GET", path: "/api/periods/open", query: "" },
        { method: "GET", path: "/api/cash-sessions", query: "" },
        {
          method: "GET",
          path: "/api/expense-categories",
          query: "?include_inactive=true",
        },
        { method: "GET", path: "/api/parties", query: "" },
        {
          method: "GET",
          path: "/api/parties/cust1/open-documents",
          query: "?entry_kind=receivable",
        },
      ]
    )
    const user = userEvent.setup()
    const { queryClient } = renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Take customer payment/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Take customer payment" })
    ).toBeInTheDocument()
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))

    // Select the known active customer through the real chooser.
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    expect(screen.getByLabelText(/^(Customer|Supplier)$/)).toHaveTextContent(
      "QA Customer"
    )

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

    // Legitimate entry to the payment/allocation step.
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", {
        name: "Payment and which invoices it covers",
      })
    ).toBeInTheDocument()

    // Failed fetch is not deletion. Empty chooser inspected through Base UI.
    await expectEmptyOpenChooser(
      user,
      /^Unpaid invoice or purchase$/,
      "Invoice or purchase"
    )
    expect(
      screen.getByText(
        "Enter a payment above zero, a card reference if needed, and an amount that covers no more than what is owed."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText("Unpaid invoices and purchases could not be loaded")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    expect(
      screen.queryByText(
        "Nothing is owed here. Applying the payment is optional."
      )
    ).not.toBeInTheDocument()

    // ALLOCATION OPTIONAL: valid tender with no allocation can Continue,
    // so the missing fetch is not a manufactured always-disabled dead end.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    })
    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
    })

    const updatesBefore =
      queryClient.getQueryState(openDocsKey)?.dataUpdateCount ?? 0
    const retryStart = audited.length
    documentsRecovered = true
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
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    const recoveredDocumentOption = await waitFor(() => {
      const trigger = screen.getByLabelText("Unpaid invoice or purchase")
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      const controls = trigger.getAttribute("aria-controls") ?? ""
      expect(controls).not.toBe("")
      const listbox = document.getElementById(controls)
      expect(listbox).not.toBeNull()
      expect(listbox).toBeVisible()
      expect(listbox?.getAttribute("role")).toBe("listbox")
      const option = within(listbox as HTMLElement).getByRole("option", {
        name: /SI-1 · still owed 550\.00/,
      })
      expect(option).toBeVisible()
      return option
    })
    await user.click(recoveredDocumentOption)
    expect(
      screen.getByLabelText("Unpaid invoice or purchase")
    ).toHaveTextContent("SI-1 · still owed 550.00")
    expect(screen.getByLabelText("Amount to apply")).toHaveValue("550.00")

    // Selected party and current task identity retained; zero mutations.
    expect(
      screen.getByRole("heading", { name: "Take customer payment" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("heading", { name: "Choose customer" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText(/^(Customer|Supplier)$/)).toHaveTextContent(
      "QA Customer"
    )
    expect(
      audited.some(
        (request) =>
          request.method === "GET" &&
          request.path === "/api/parties/cust1/open-documents" &&
          request.query === "?entry_kind=receivable"
      )
    ).toBe(true)
    expectCleanLedger(audited, violations)
  })

  function prerequisiteLedger(
    partyResponse: () => Response | Promise<Response>,
    documentResponse: () => Response | Promise<Response>
  ) {
    return createRequestLedger(
      {
        "/api/transaction-date": () =>
          json(foundationDateReadiness("2026-01-15")),
        "/api/periods/open": () => json(januaryPeriod),
        "/api/cash-sessions": () => json([]),
        "/api/expense-categories": () => json([]),
        "/api/parties": partyResponse,
        "/api/parties/cust1/open-documents": documentResponse,
      },
      [
        { method: "GET", path: "/api/transaction-date", query: "" },
        { method: "GET", path: "/api/periods/open", query: "" },
        { method: "GET", path: "/api/cash-sessions", query: "" },
        {
          method: "GET",
          path: "/api/expense-categories",
          query: "?include_inactive=true",
        },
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

  it.each(["parties", "outstanding documents"])(
    "distinguishes pending %s from successful empty results without posting",
    async (kind) => {
      adoptDiagnosticAccountant()
      const gate = deferred<Response>()
      const { audited, violations } = prerequisiteLedger(
        () => (kind === "parties" ? gate.promise : json([recoveredCustomer])),
        () => (kind === "outstanding documents" ? gate.promise : json([]))
      )
      const user = userEvent.setup()
      const { queryClient } = renderMoney()
      await user.click(
        screen.getByRole("button", { name: /Take customer payment/ })
      )
      await user.click(await screen.findByLabelText("Accounting period"))
      await user.click(await screen.findByRole("option", { name: /January/ }))
      if (kind === "outstanding documents") {
        await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
        await user.click(
          await screen.findByRole("option", { name: "QA Customer" })
        )
        await user.click(screen.getByRole("button", { name: "Continue" }))
        await user.type(screen.getByLabelText("Card terminal QAR"), "10.01")
        await user.type(screen.getByLabelText("Terminal reference"), "T-KEEP")
        expect(
          screen.getByText("Loading unpaid invoices and purchases…")
        ).toBeInTheDocument()
        expect(
          screen.queryByText(
            "Nothing is owed here. Applying the payment is optional."
          )
        ).not.toBeInTheDocument()
      } else {
        expect(screen.getByText("Loading customers…")).toBeInTheDocument()
        expect(
          screen.queryByText("No active customers available.")
        ).not.toBeInTheDocument()
      }
      await act(async () => {
        gate.resolve(json([]))
      })
      const key =
        kind === "parties"
          ? businessQueryKey(["parties"])
          : businessQueryKey([
              "parties",
              "cust1",
              "open-documents",
              "receivable",
            ])
      await waitFor(() => {
        expect(queryClient.getQueryState(key)?.status).toBe("success")
        expect(queryClient.getQueryState(key)?.fetchStatus).toBe("idle")
      })
      expect(
        screen.getByText(
          kind === "parties"
            ? "No active customers available."
            : "Nothing is owed here. Applying the payment is optional."
        )
      ).toBeInTheDocument()
      await expectEmptyOpenChooser(
        user,
        kind === "parties"
          ? /^(Customer|Supplier)$/
          : /^Unpaid invoice or purchase$/,
        kind === "parties" ? "Choose customer" : "Invoice or purchase"
      )
      if (kind === "outstanding documents") {
        expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("10.01")
        expect(screen.getByLabelText("Terminal reference")).toHaveValue(
          "T-KEEP"
        )
        expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
      } else {
        expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
          "January"
        )
        expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
      }
      expectCleanLedger(audited, violations)
    }
  )

  it("retains selected party, tender and allocation across failed refetch and targeted recovery", async () => {
    adoptDiagnosticAccountant()
    let fail = false
    const { audited, violations } = prerequisiteLedger(
      () =>
        fail
          ? json({ error: { code: "internal", message: "unavailable" } }, 500)
          : json([recoveredCustomer]),
      () =>
        fail
          ? json({ error: { code: "internal", message: "unavailable" } }, 500)
          : json([recoveredDocument])
    )
    const user = userEvent.setup()
    const { queryClient } = renderMoney()
    await user.click(
      screen.getByRole("button", { name: /Take customer payment/ })
    )
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Card terminal QAR"), "550.01")
    await user.type(screen.getByLabelText("Terminal reference"), "T-KEEP")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    await user.clear(screen.getByLabelText("Amount to apply"))
    await user.type(screen.getByLabelText("Amount to apply"), "5.01")
    const partyKey = businessQueryKey(["parties"])
    const docsKey = businessQueryKey([
      "parties",
      "cust1",
      "open-documents",
      "receivable",
    ])
    fail = true
    await act(async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: partyKey, exact: true }),
        queryClient.invalidateQueries({ queryKey: docsKey, exact: true }),
      ])
    })
    await waitFor(() => {
      expect(queryClient.getQueryState(partyKey)?.status).toBe("error")
      expect(queryClient.getQueryState(partyKey)?.fetchStatus).toBe("idle")
      expect(queryClient.getQueryState(docsKey)?.status).toBe("error")
      expect(queryClient.getQueryState(docsKey)?.fetchStatus).toBe("idle")
      expect(
        screen.getByRole("heading", {
          name: "Payment and which invoices it covers",
        })
      ).toBeVisible()
      expect(
        screen.getByText("Unpaid invoices and purchases could not be loaded")
      ).toBeVisible()
      expect(
        screen.queryByText(
          "Outstanding document is no longer available. Choose another document."
        )
      ).not.toBeInTheDocument()
      expect(
        screen.getByLabelText("Unpaid invoice or purchase")
      ).toHaveTextContent("SI-1 · still owed 550.00")
      expect(screen.getByLabelText("Amount to apply")).toHaveValue("5.01")
      expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("550.01")
      expect(screen.getByLabelText("Terminal reference")).toHaveValue("T-KEEP")
    })
    const documentUpdates =
      queryClient.getQueryState(docsKey)?.dataUpdateCount ?? 0
    const retryStart = audited.length
    fail = false
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => {
      const state = queryClient.getQueryState(docsKey)
      expect(state?.fetchStatus).toBe("idle")
      expect(state?.dataUpdateCount).toBeGreaterThan(documentUpdates)
    })
    expect(audited.slice(retryStart)).toEqual([
      {
        method: "GET",
        path: "/api/parties/cust1/open-documents",
        query: "?entry_kind=receivable",
      },
    ])
    expect(screen.getByLabelText("Amount to apply")).toHaveValue("5.01")
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText(/^(Customer|Supplier)$/)).toHaveTextContent(
      "QA Customer"
    )
    expect(screen.getByLabelText("Accounting period")).toHaveTextContent(
      "January"
    )
    const partyUpdates =
      queryClient.getQueryState(partyKey)?.dataUpdateCount ?? 0
    const partyRetryStart = audited.length
    await user.click(screen.getByRole("button", { name: "Retry customers" }))
    await waitFor(() => {
      const state = queryClient.getQueryState(partyKey)
      expect(state?.fetchStatus).toBe("idle")
      expect(state?.dataUpdateCount).toBeGreaterThan(partyUpdates)
    })
    expect(audited.slice(partyRetryStart)).toEqual([
      { method: "GET", path: "/api/parties", query: "" },
    ])
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(screen.getByLabelText("Amount to apply")).toHaveValue("5.01")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("T-KEEP")
    expectCleanLedger(audited, violations)
  })
})
