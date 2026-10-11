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
import { useState } from "react"

import {
  MoneyForm,
  MoneyFormTaskHost,
  type MoneyFormPayload,
} from "./money-form"
import type { DocumentView, OpenPeriod } from "@/lib/types"
import { keys } from "@/lib/query-keys"
import { postReceipt } from "@/lib/api"
import { useBusinessAction } from "@/lib/use-business-action"
import { sessionRuntime } from "@/lib/session-runtime"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"

afterEach(() => {
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function postedDoc(docNumber: string, partyId: string) {
  return {
    id: `doc-${docNumber}`,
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

function stubFetch(
  openDocs: unknown[] | (() => unknown[]),
  onSubmitBody?: (body: never) => void,
  openPeriods?: () => OpenPeriod[]
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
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
      if (url.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-01-15"))
      if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open")) {
        return json(
          openPeriods?.() ?? [
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ]
        )
      }
      if (url.endsWith("/api/cash-sessions")) return json([])
      if (url.includes("/open-documents"))
        return json(typeof openDocs === "function" ? openDocs() : openDocs)
      if (url.endsWith("/api/receipts") && init?.method === "POST") {
        if (typeof init.body === "string") {
          onSubmitBody?.(JSON.parse(init.body) as never)
        }
        return json(postedDoc("CR-1", "cust1"))
      }
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
}

function renderForm(
  onSubmit: (payload: never) => Promise<never>,
  historical = false
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MoneyForm
        title="Customer receipt"
        description="Credits AR. Does not create revenue."
        partyMode="customer"
        allowAllocations
        allocateKind="receivable"
        submitLabel="Save payment"
        historicalOperation={historical ? "customer_receipt" : undefined}
        onSubmit={onSubmit as never}
        onBusyChange={() => {}}
      />
    </QueryClientProvider>
  )
  return { ...view, queryClient }
}

async function reachPaymentStep(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByLabelText("Accounting period"))
  await user.click(await screen.findByRole("option", { name: /January/ }))
  await user.click(await screen.findByLabelText("Customer"))
  await user.click(await screen.findByRole("option", { name: "QA Customer" }))
  await user.click(screen.getByRole("button", { name: "Continue" }))
  await screen.findByLabelText("Cash QAR")
}

describe("MoneyForm allocation", () => {
  it.each([false, true])(
    "shows and retains the automatic period through review and Back (explicit change: %s)",
    async (changePeriod) => {
      const january: OpenPeriod = {
        id: "per1",
        name: "January",
        starts_on: "2026-01-01",
        ends_on: "2026-01-31",
      }
      let openPeriods = [january]
      const commands: MoneyFormPayload[] = []
      stubFetch([], undefined, () => openPeriods)
      const user = userEvent.setup()
      const { queryClient } = renderForm(async (payload: MoneyFormPayload) => {
        commands.push(payload)
        return postedDoc("CR-1", "cust1") as never
      }, true)
      await waitFor(() =>
        expect(
          screen.getByRole("combobox", { name: "Accounting period" })
        ).toHaveTextContent("January")
      )
      await user.click(screen.getByLabelText("Customer"))
      await user.click(
        await screen.findByRole("option", { name: "QA Customer" })
      )
      await user.click(screen.getByRole("button", { name: "Continue" }))
      await user.type(screen.getByLabelText("Bank transfer QAR"), "25")
      await user.click(screen.getByRole("button", { name: "Continue" }))
      const review = screen.getByRole("region", {
        name: "Check before saving",
      })
      expect(within(review).getByText("Accounting period")).toBeInTheDocument()
      expect(within(review).getByText("January 2026-01-01")).toBeInTheDocument()
      openPeriods = [
        { ...january, id: "replacement", name: "Replacement January" },
      ]
      await act(async () => {
        await queryClient.refetchQueries({ queryKey: keys.openPeriods })
      })
      expect(within(review).getByText("January 2026-01-01")).toBeInTheDocument()
      await screen.findByText(
        /Choose an open accounting period before saving\./
      )
      expect(
        screen.queryByRole("button", { name: "Save payment" })
      ).not.toBeInTheDocument()
      expect(commands).toHaveLength(0)
      await user.click(screen.getByRole("button", { name: "Back" }))
      expect(
        screen.getByText(/Chosen accounting period: January 2026-01-01\./)
      ).toBeInTheDocument()
      expect(
        screen.getByRole("combobox", { name: "Accounting period" })
      ).toHaveTextContent("Open period")
      openPeriods = [january]
      await act(async () => {
        await queryClient.refetchQueries({ queryKey: keys.openPeriods })
      })
      await waitFor(() =>
        expect(
          screen.getByRole("combobox", { name: "Accounting period" })
        ).toHaveTextContent("January")
      )
      openPeriods = [
        january,
        { ...january, id: "replacement", name: "Replacement January" },
      ]
      await act(async () => {
        await queryClient.refetchQueries({ queryKey: keys.openPeriods })
      })
      expect(
        screen.getByRole("combobox", { name: "Accounting period" })
      ).toHaveTextContent("January")
      if (changePeriod) {
        await user.click(
          screen.getByRole("combobox", { name: "Accounting period" })
        )
        await user.click(
          await screen.findByRole("option", { name: /Replacement January/ })
        )
      }
      await user.click(screen.getByRole("button", { name: "Continue" }))
      await user.click(screen.getByRole("button", { name: "Continue" }))
      expect(
        screen.getByRole("region", { name: "Check before saving" })
      ).toHaveTextContent(
        changePeriod ? "Replacement January 2026-01-01" : "January 2026-01-01"
      )
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await screen.findByText("Saved CR-1")
      expect(
        screen.getByText(
          "Saved. The balance is updated and the form is cleared."
        )
      ).toBeInTheDocument()
      expect(commands).toEqual([
        {
          idempotency_key: expect.any(String),
          period_id: changePeriod ? "replacement" : "per1",
          party_id: "cust1",
          settlements: [{ method: "bank_transfer", amount: "25.00" }],
          allocations: [],
        },
      ])
    }
  )
  it("uses decimal input and reports a precise reason per allocation failure", async () => {
    stubFetch([
      {
        document_id: "sale-1",
        doc_number: "SI-1",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "550.00",
      },
    ])
    const user = userEvent.setup()
    renderForm(async () => postedDoc("CR-1", "cust1") as never)
    await reachPaymentStep(user)

    const allocation = screen.getByLabelText("Amount to apply")
    expect(allocation).toHaveAttribute("inputmode", "decimal")

    // Amount without a selected document.
    await user.type(allocation, "10")
    expect(
      await screen.findByText(
        "Choose the invoice or purchase this amount is for."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.clear(allocation)

    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    expect(allocation).toHaveValue("550.00")
    expect(
      screen.queryByText("Enter an amount with up to 2 decimals.")
    ).not.toBeInTheDocument()

    await user.clear(allocation)
    await user.type(allocation, "abc")
    expect(
      await screen.findByText("Enter an amount with up to 2 decimals.")
    ).toBeInTheDocument()

    await user.clear(allocation)
    await user.type(allocation, "0")
    expect(
      await screen.findByText("The amount must be more than zero.")
    ).toBeInTheDocument()

    await user.clear(allocation)
    await user.type(allocation, "-5")
    expect(
      await screen.findByText("The amount cannot be negative.")
    ).toBeInTheDocument()

    await user.clear(allocation)
    await user.type(allocation, "600")
    expect(
      await screen.findByText(/is more than the payment of 550\.00/)
    ).toBeInTheDocument()
    expect(allocation).toHaveAttribute(
      "aria-describedby",
      "customer-receipt-aamt-error"
    )
    expect(allocation).toHaveAccessibleDescription(
      /is more than the payment of 550\.00/
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()

    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(screen.getByLabelText("Cash QAR"), "700")
    expect(
      await screen.findByText(/is more than the 550\.00 still owed on SI-1/)
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
  })

  it("recovers from an allocation error and posts staff input as canonical money", async () => {
    stubFetch([
      {
        document_id: "sale-1",
        doc_number: "SI-1",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "550.00",
      },
    ])
    const user = userEvent.setup()
    let recovered: {
      allocations: { document_id: string; amount: string }[]
    } | null = null
    const onSubmit = vi.fn(
      async (payload: {
        allocations: { document_id: string; amount: string }[]
      }) => {
        recovered = payload
        return postedDoc("CR-1", "cust1") as never
      }
    )
    renderForm(onSubmit)
    await reachPaymentStep(user)

    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    const allocation = screen.getByLabelText("Amount to apply")
    await user.clear(allocation)
    await user.type(allocation, "600")
    expect(
      await screen.findByText(/is more than the payment of 550\.00/)
    ).toBeInTheDocument()
    expect(allocation).toHaveAccessibleDescription(
      /is more than the payment of 550\.00/
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()

    await user.clear(allocation)
    await user.type(allocation, "5")
    await waitFor(() =>
      expect(
        screen.queryByText(/is more than the payment of 550\.00/)
      ).not.toBeInTheDocument()
    )
    expect(allocation).not.toHaveAttribute("aria-describedby")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("QAR 5.00 to SI-1")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(recovered).toMatchObject({
      allocations: [{ document_id: "sale-1", amount: "5.00" }],
    })
    expect(await screen.findByText("Saved CR-1")).toBeInTheDocument()
  })

  it("enforces exact large-amount caps and posts the exact cap", async () => {
    stubFetch([
      {
        document_id: "sale-big",
        doc_number: "SI-BIG",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "12345678901234567890.55",
      },
    ])
    const user = userEvent.setup()
    let large: {
      allocations: { document_id: string; amount: string }[]
    } | null = null
    const onSubmit = vi.fn(
      async (payload: {
        allocations: { document_id: string; amount: string }[]
      }) => {
        large = payload
        return postedDoc("CR-1", "cust1") as never
      }
    )
    renderForm(onSubmit)
    await reachPaymentStep(user)

    await user.type(
      screen.getByLabelText("Cash QAR"),
      "99999999999999999999.99"
    )
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", {
        name: /SI-BIG · still owed 12345678901234567890\.55/,
      })
    )
    const allocation = screen.getByLabelText("Amount to apply")
    expect(allocation).toHaveValue("12345678901234567890.55")

    await user.clear(allocation)
    await user.type(allocation, "12345678901234567890.56")
    expect(
      await screen.findByText(
        /is more than the 12345678901234567890\.55 still owed on SI-BIG/
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()

    await user.clear(allocation)
    await user.type(allocation, "12345678901234567890.55")
    await waitFor(() =>
      expect(
        screen.queryByText(
          /is more than the 12345678901234567890\.55 still owed on SI-BIG/
        )
      ).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByText("QAR 12,345,678,901,234,567,890.55 to SI-BIG")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(large).toMatchObject({
      allocations: [
        {
          document_id: "sale-big",
          amount: "12345678901234567890.55",
        },
      ],
    })
  })

  it("posts empty allocations when no document is selected and never posts an unselected amount", async () => {
    stubFetch([])
    const user = userEvent.setup()
    let empty: { allocations: unknown[] } | null = null
    const onSubmit = vi.fn(async (payload: { allocations: unknown[] }) => {
      empty = payload
      return postedDoc("CR-1", "cust1") as never
    })
    renderForm(onSubmit)
    await reachPaymentStep(user)

    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.type(screen.getByLabelText("Amount to apply"), "10")
    expect(
      await screen.findByText(
        "Choose the invoice or purchase this amount is for."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(onSubmit).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText("Amount to apply"))
    await waitFor(() =>
      expect(
        screen.queryByText("Choose the invoice or purchase this amount is for.")
      ).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByText("Not applied to an invoice")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(empty).toMatchObject({ allocations: [] })
  })

  it("reports malformed tender without fabricating a zero total", async () => {
    stubFetch([
      {
        document_id: "sale-1",
        doc_number: "SI-1",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "550.00",
      },
    ])
    const user = userEvent.setup()
    let malformed: {
      allocations: { document_id: string; amount: string }[]
    } | null = null
    const onSubmit = vi.fn(
      async (payload: {
        allocations: { document_id: string; amount: string }[]
      }) => {
        malformed = payload
        return postedDoc("CR-1", "cust1") as never
      }
    )
    renderForm(onSubmit)
    await reachPaymentStep(user)

    await user.type(screen.getByLabelText("Cash QAR"), "abc")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    const allocation = screen.getByLabelText("Amount to apply")
    await user.clear(allocation)
    await user.type(allocation, "5")
    expect(
      await screen.findByText(
        "Enter valid payment amounts before applying them."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/exceeds payment tender 0\.00/)
    ).not.toBeInTheDocument()
    expect(allocation).toHaveAccessibleDescription(
      "Enter valid payment amounts before applying them."
    )
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()

    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await waitFor(() =>
      expect(
        screen.queryByText("Enter valid payment amounts before applying them.")
      ).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(malformed).toMatchObject({
      allocations: [{ document_id: "sale-1", amount: "5.00" }],
    })
  })

  it("blocks a large allocation one cent above tender and posts the exact tender", async () => {
    stubFetch([
      {
        document_id: "sale-huge",
        doc_number: "SI-HUGE",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "9999999999999999.99",
      },
    ])
    const user = userEvent.setup()
    let huge: {
      allocations: { document_id: string; amount: string }[]
    } | null = null
    const onSubmit = vi.fn(
      async (payload: {
        allocations: { document_id: string; amount: string }[]
      }) => {
        huge = payload
        return postedDoc("CR-1", "cust1") as never
      }
    )
    renderForm(onSubmit)
    await reachPaymentStep(user)

    await user.type(screen.getByLabelText("Cash QAR"), "9007199254740993")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", {
        name: /SI-HUGE · still owed 9999999999999999\.99/,
      })
    )
    const allocation = screen.getByLabelText("Amount to apply")
    await user.clear(allocation)
    await user.type(allocation, "9007199254740993.01")
    expect(
      await screen.findByText(
        /is more than the payment of 9007199254740993\.00/
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()

    await user.clear(allocation)
    await user.type(allocation, "9007199254740993")
    await waitFor(() =>
      expect(
        screen.queryByText(/is more than the payment of 9007199254740993\.00/)
      ).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(huge).toMatchObject({
      allocations: [
        {
          document_id: "sale-huge",
          amount: "9007199254740993.00",
        },
      ],
    })
  })

  it("drops a refetch-removed document without fabricating open zero", async () => {
    const paidDoc = {
      document_id: "sale-1",
      doc_number: "SI-1",
      doc_type: "sale",
      entry_kind: "receivable",
      open_amount: "550.00",
    }
    let rows: unknown[] = [paidDoc]
    stubFetch(() => rows)
    const user = userEvent.setup()
    let refetched: {
      allocations: { document_id: string; amount: string }[]
    } | null = null
    const onSubmit = vi.fn(
      async (payload: {
        allocations: { document_id: string; amount: string }[]
      }) => {
        refetched = payload
        return postedDoc("CR-1", "cust1") as never
      }
    )
    const { queryClient } = renderForm(onSubmit)
    await reachPaymentStep(user)

    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    const allocation = screen.getByLabelText("Amount to apply")
    expect(allocation).toHaveValue("550.00")

    rows = []
    await act(async () => {
      await queryClient.invalidateQueries()
    })
    // The paid-away document vanishes from refetched options and AppSelect
    // drops the now-unknown value with its auto-filled amount: no fabricated
    // open 0.00, no UUID advertised, no ghost row available to post.
    await waitFor(() =>
      expect(
        screen.getByLabelText("Unpaid invoice or purchase")
      ).not.toHaveTextContent("SI-1")
    )
    expect(allocation).toHaveValue("")
    expect(screen.queryByText(/open 0\.00/)).not.toBeInTheDocument()
    expect(screen.queryByText(/sale-1/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByText("Not applied to an invoice")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(refetched).toMatchObject({ allocations: [] })

    await user.click(screen.getByRole("button", { name: "Start another" }))
    rows = [paidDoc]
    await act(async () => {
      await queryClient.invalidateQueries()
    })
    await user.click(await screen.findByLabelText("Accounting period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(await screen.findByLabelText("Customer"))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "550")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    const recovery = screen.getByLabelText("Amount to apply")
    await user.clear(recovery)
    await user.type(recovery, "5")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("QAR 5.00 to SI-1")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2))
    expect(refetched).toMatchObject({
      allocations: [{ document_id: "sale-1", amount: "5.00" }],
    })
  })

  it("reports late refresh failures only on their own posted attempt", async () => {
    stubFetch([])
    const user = userEvent.setup()
    const onSubmit = vi.fn(async () => postedDoc("CR-1", "cust1") as never)
    const { queryClient } = renderForm(onSubmit)
    await reachPaymentStep(user)
    const rejectRefreshes: ((reason: Error) => void)[] = []
    const invalidate = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockImplementation(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectRefreshes.push(reject)
          })
      )

    await user.type(screen.getByLabelText("Cash QAR"), "10")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(
      await screen.findByRole("button", { name: "Save payment" })
    )
    await screen.findByText("Saved CR-1")
    expect(rejectRefreshes.length).toBeGreaterThan(1)

    await act(async () => {
      rejectRefreshes.shift()?.(new Error("refresh failed"))
    })
    expect(
      screen.getByText(
        "Payment saved. Reload the page to see the latest details."
      )
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Start another" }))
    expect(
      screen.queryByText(/Some displayed data could not refresh/)
    ).not.toBeInTheDocument()
    await act(async () => {
      for (const reject of rejectRefreshes.splice(0))
        reject(new Error("refresh failed"))
    })
    expect(
      screen.queryByText(/Some displayed data could not refresh/)
    ).not.toBeInTheDocument()
    expect(
      await screen.findByLabelText("Accounting period")
    ).toBeInTheDocument()
    expect(onSubmit).toHaveBeenCalledTimes(1)
    invalidate.mockRestore()
  })

  it("keeps a genuine zero open cap as an exact known-cap overflow", async () => {
    stubFetch([
      {
        document_id: "sale-zero",
        doc_number: "SI-ZERO",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "0.00",
      },
    ])
    const user = userEvent.setup()
    renderForm(async () => postedDoc("CR-1", "cust1") as never)
    await reachPaymentStep(user)

    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-ZERO · still owed 0\.00/ })
    )
    const allocation = screen.getByLabelText("Amount to apply")
    await user.clear(allocation)
    await user.type(allocation, "5")
    expect(
      await screen.findByText(
        "The amount is more than the 0.00 still owed on SI-ZERO."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
  })
})

describe("MoneyForm hosted task lifetime", () => {
  function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  function postedReceipt(docNumber: string, partyId: string): DocumentView {
    return { ...postedDoc(docNumber, partyId), original_on_account: "0.00" }
  }

  function renderHosted(
    onSubmit: (payload: MoneyFormPayload) => Promise<DocumentView>,
    hostKey = "customer-payment"
  ) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    function Harness({ activeKey }: { activeKey: string }) {
      const [visible, setVisible] = useState(true)
      const formProps = {
        title: "Customer receipt",
        description: "Credits AR. Does not create revenue.",
        partyMode: "customer" as const,
        allowAllocations: true,
        allocateKind: "receivable" as const,
        submitLabel: "Save payment",
        onSubmit,
        onBusyChange: () => {},
      }
      return (
        <QueryClientProvider client={queryClient}>
          <MoneyFormTaskHost key={activeKey} {...formProps}>
            <button type="button" onClick={() => setVisible((next) => !next)}>
              Toggle presentation
            </button>
            {visible ? <MoneyForm {...formProps} /> : <p>Sheet replaced</p>}
          </MoneyFormTaskHost>
        </QueryClientProvider>
      )
    }
    const view = render(<Harness activeKey={hostKey} />)
    return {
      ...view,
      queryClient,
      rerenderHost: (nextKey: string) =>
        view.rerender(<Harness activeKey={nextKey} />),
    }
  }

  async function reachReview(user: ReturnType<typeof userEvent.setup>) {
    await reachPaymentStep(user)
    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("QAR 550.00 to SI-1")).toBeInTheDocument()
  }

  it("keeps draft, step and key across presentation replacement and posts once", async () => {
    stubFetch([
      {
        document_id: "sale-1",
        doc_number: "SI-1",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "550.00",
      },
    ])
    const gate = deferred<DocumentView>()
    const payloads: MoneyFormPayload[] = []
    const onSubmit = vi.fn(async (payload: MoneyFormPayload) => {
      payloads.push(payload)
      return gate.promise
    })
    const user = userEvent.setup()
    renderHosted(onSubmit)
    await reachReview(user)

    // Breakpoint replaces the sheet subtree while the hosted task persists.
    await user.click(
      screen.getByRole("button", { name: "Toggle presentation" })
    )
    expect(screen.getByText("Sheet replaced")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Toggle presentation" })
    )
    expect(await screen.findByText("QAR 550.00 to SI-1")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    // Replacement during the unresolved post keeps the pending lock and key.
    await user.click(
      screen.getByRole("button", { name: "Toggle presentation" })
    )
    await user.click(
      screen.getByRole("button", { name: "Toggle presentation" })
    )
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const dispatchKey = payloads[0].idempotency_key
    expect(dispatchKey).toMatch(/^mo-/)

    gate.resolve(postedReceipt("CR-1", "cust1"))
    expect(await screen.findByText("Saved CR-1")).toBeInTheDocument()
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(payloads[0].idempotency_key).toBe(dispatchKey)
  })

  it("retains the task and key on rejection and retries with the same key", async () => {
    stubFetch([
      {
        document_id: "sale-1",
        doc_number: "SI-1",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "550.00",
      },
    ])
    const firstGate = deferred<DocumentView>()
    const secondGate = deferred<DocumentView>()
    const payloads: MoneyFormPayload[] = []
    const onSubmit = vi.fn(async (payload: MoneyFormPayload) => {
      payloads.push(payload)
      return payloads.length === 1 ? firstGate.promise : secondGate.promise
    })
    const user = userEvent.setup()
    renderHosted(onSubmit)
    await reachReview(user)

    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    // Presentation is replaced while the first request is unresolved;
    // rejection lands only afterward on the retained task.
    await user.click(
      screen.getByRole("button", { name: "Toggle presentation" })
    )
    await user.click(
      screen.getByRole("button", { name: "Toggle presentation" })
    )
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    firstGate.reject(new Error("write failed"))
    expect(await screen.findByText("write failed")).toBeInTheDocument()
    // Same editable task: step, full tender/allocation and values retained.
    expect(await screen.findByText("QAR 550.00 to SI-1")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save payment" })).toBeEnabled()

    await user.click(screen.getByRole("button", { name: "Save payment" }))
    expect(await screen.findByRole("button", { name: /Saving/ })).toBeDisabled()
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2))
    // Exactly one explicit retry with the identical full payload and key.
    expect(payloads[1]).toEqual(payloads[0])
    expect(payloads[1].idempotency_key).toMatch(/^mo-/)
    secondGate.resolve(postedReceipt("CR-1", "cust1"))
    expect(await screen.findByText("Saved CR-1")).toBeInTheDocument()
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })

  it("does not leak one customer action draft into another", async () => {
    stubFetch([
      {
        document_id: "sale-1",
        doc_number: "SI-1",
        doc_type: "sale",
        entry_kind: "receivable",
        open_amount: "550.00",
      },
    ])
    const user = userEvent.setup()
    const { rerenderHost } = renderHosted(
      async () => postedDoc("CR-1", "cust1") as never
    )
    await reachPaymentStep(user)
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByText("Not applied to an invoice")
    ).toBeInTheDocument()

    rerenderHost("customer-deposit")
    expect(
      await screen.findByRole("heading", { name: "Choose customer" })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Cash QAR")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Customer")).not.toHaveTextContent(
      "QA Customer"
    )
  })
})

describe("MoneyForm task-local outcome recovery", () => {
  const customer = {
    id: "cust1",
    display_name: "QA Customer",
    is_customer: true,
    is_supplier: false,
    notes: "",
    is_active: true,
  }
  const outstanding = {
    document_id: "sale-1",
    doc_number: "SI-1",
    doc_type: "sale",
    entry_kind: "receivable",
    open_amount: "550.00",
  }

  afterEach(() => {
    sessionRuntime.adopt(null, true)
  })

  function renderRecovery(
    respond: (attempt: number) => Promise<Response>,
    historical = false
  ) {
    act(() =>
      sessionRuntime.adopt(
        { id: "u1", username: "books", role: "accountant" },
        true
      )
    )
    const commands: MoneyFormPayload[] = []
    const reads: string[] = []
    let partyRows = [customer]
    let documentRows = [outstanding]
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(String(input), "http://localhost")
        if (init?.method === "POST" && url.pathname === "/api/receipts") {
          expect(typeof init.body).toBe("string")
          if (typeof init.body !== "string")
            throw new Error("Receipt request body must be a JSON string.")
          commands.push(JSON.parse(init.body) as MoneyFormPayload)
          return respond(commands.length)
        }
        expect(init?.method).toBe("GET")
        reads.push(`${url.pathname}${url.search}`)
        if (url.pathname === "/api/parties") return json(partyRows)
        if (url.pathname === "/api/periods/open")
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.pathname === "/api/transaction-date")
          return json({
            ...foundationDateReadiness("2026-01-15"),
            can_post_historical: true,
            historical_posting_enabled: true,
          })
        if (url.pathname === "/api/cash-sessions") return json([])
        if (
          url.pathname === "/api/parties/cust1/open-documents" &&
          url.search === "?entry_kind=receivable"
        )
          return json(documentRows)
        throw new Error(`Unexpected request ${url.pathname}${url.search}`)
      })
    )
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    function Standalone() {
      const businessAction = useBusinessAction()
      return (
        <MoneyForm
          title="Customer receipt"
          description="Credits AR."
          partyMode="customer"
          allowAllocations
          allocateKind="receivable"
          submitLabel="Save payment"
          historicalOperation={historical ? "customer_receipt" : undefined}
          onBusyChange={() => {}}
          onSubmit={(payload) => businessAction(() => postReceipt(payload))}
        />
      )
    }
    const view = render(
      <QueryClientProvider client={queryClient}>
        <Standalone />
      </QueryClientProvider>
    )
    return {
      ...view,
      queryClient,
      commands,
      reads,
      removePrerequisites: () => {
        partyRows = []
        documentRows = []
      },
    }
  }

  async function reviewExact(
    user: ReturnType<typeof userEvent.setup>,
    historical = false
  ) {
    if (historical) {
      await screen.findByLabelText("Date")
      fireEvent.change(screen.getByLabelText("Date"), {
        target: { value: "2026-01-10" },
      })
      await user.type(
        await screen.findByLabelText("Reason for earlier date"),
        "Late bank record"
      )
    }
    await reachPaymentStep(user)
    await user.type(
      screen.getByLabelText(
        historical ? "Bank transfer QAR" : "Card terminal QAR"
      ),
      "550.00"
    )
    if (!historical)
      await user.type(screen.getByLabelText("Terminal reference"), "T-EXACT")
    await user.click(screen.getByLabelText("Unpaid invoice or purchase"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · still owed 550\.00/ })
    )
    await user.clear(screen.getByLabelText("Amount to apply"))
    await user.type(screen.getByLabelText("Amount to apply"), "5.01")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await screen.findByRole("heading", { name: "Review payment" })
  }

  function unknownResponse(kind: string) {
    if (kind === "transport")
      return Promise.reject(new Error("connection lost"))
    if (kind === "body read") {
      const response = json(postedDoc("CR-1", "cust1"))
      vi.spyOn(response, "text").mockRejectedValue(
        new Error("body read failed")
      )
      return Promise.resolve(response)
    }
    if (kind === "empty success")
      return Promise.resolve(new Response("", { status: 200 }))
    if (kind === "no content")
      return Promise.resolve(new Response(null, { status: 204 }))
    if (kind === "non-JSON400")
      return Promise.resolve(new Response("gateway rejection", { status: 400 }))
    if (kind === "malformedJSON403")
      return Promise.resolve(new Response('{"error":', { status: 403 }))
    if (kind === "empty400")
      return Promise.resolve(new Response("", { status: 400 }))
    if (kind === "unrecognized400")
      return Promise.resolve(
        json(
          {
            error: {
              code: "unexpected_gateway",
              message: "Unrecognized response",
            },
          },
          400
        )
      )
    if (kind === "wrong-pair403")
      return Promise.resolve(
        json(
          {
            error: {
              code: "validation_failed",
              message: "Unrecognized code/status pair",
            },
          },
          403
        )
      )
    return Promise.resolve(
      json(
        { error: { code: "internal", message: "write failed" } },
        Number(kind)
      )
    )
  }

  it.each([
    "transport",
    "500",
    "503",
    "body read",
    "empty success",
    "no content",
    "non-JSON400",
    "malformedJSON403",
    "empty400",
    "unrecognized400",
    "wrong-pair403",
  ])(
    "freezes standalone %s outcome and retries complete current card command",
    async (kind) => {
      const { commands, queryClient, removePrerequisites } = renderRecovery(
        async (attempt) =>
          attempt === 1
            ? unknownResponse(kind)
            : json(postedDoc("CR-1", "cust1"))
      )
      const user = userEvent.setup()
      await reviewExact(user)
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await screen.findByText("We couldn’t confirm the payment was saved")
      expect(
        screen.queryByRole("button", { name: /Saving/ })
      ).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      await user.click(screen.getByRole("button", { name: "Back" }))
      expect(
        screen.queryByLabelText("Card terminal QAR")
      ).not.toBeInTheDocument()
      expect(commands).toHaveLength(1)
      expect(commands[0]).toEqual({
        period_id: "per1",
        party_id: "cust1",
        settlements: [
          {
            method: "card_terminal",
            amount: "550.00",
            terminal_reference: "T-EXACT",
          },
        ],
        allocations: [{ document_id: "sale-1", amount: "5.01" }],
        idempotency_key: expect.stringMatching(/^mo-/),
      })
      removePrerequisites()
      await act(async () => {
        await queryClient.invalidateQueries()
      })
      expect(
        screen.getByRole("heading", { name: "Review payment" })
      ).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Save payment" })).toBeEnabled()
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await screen.findByText("Saved CR-1")
      expect(commands).toHaveLength(2)
      expect(commands[1]).toEqual(commands[0])
    }
  )

  it.each([
    { status: 400, code: "validation_failed" },
    { status: 403, code: "forbidden" },
    { status: 409, code: "idempotency_mismatch" },
    { status: 409, code: "conflict" },
    { status: 409, code: "period_closed" },
    { status: 409, code: "version_conflict" },
  ])(
    "keeps unknown historical bank command after subsequent $status/$code rejection",
    async ({ status, code }) => {
      const { commands, queryClient, removePrerequisites } = renderRecovery(
        async (attempt) =>
          attempt === 1
            ? unknownResponse("transport")
            : attempt === 2
              ? json(
                  {
                    error: {
                      code,
                      message: "Current attempt rejected",
                    },
                  },
                  status
                )
              : json(postedDoc("CR-HIST", "cust1")),
        true
      )
      const user = userEvent.setup()
      await reviewExact(user, true)
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await screen.findByText("We couldn’t confirm the payment was saved")
      removePrerequisites()
      await act(async () => {
        await queryClient.invalidateQueries()
      })
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await screen.findByText("Current attempt rejected")
      expect(
        screen.getByText("We couldn’t confirm the payment was saved")
      ).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      expect(
        screen.queryByRole("button", { name: "Start another" })
      ).not.toBeInTheDocument()
      expect(commands[0]).toEqual({
        period_id: "per1",
        party_id: "cust1",
        transaction_date: "2026-01-10",
        backdate_reason: "Late bank record",
        settlements: [{ method: "bank_transfer", amount: "550.00" }],
        allocations: [{ document_id: "sale-1", amount: "5.01" }],
        idempotency_key: expect.stringMatching(/^mo-/),
      })
      expect(commands[1]).toEqual(commands[0])
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await screen.findByText("Saved CR-HIST")
      expect(commands[2]).toEqual(commands[0])
    }
  )

  it.each(["idempotency_mismatch", "unexpected_conflict"])(
    "retains initial 409 %s as an uncertain command",
    async (code) => {
      const { commands } = renderRecovery(async (attempt) =>
        attempt === 1
          ? json({ error: { code, message: "Uncertain conflict" } }, 409)
          : json(postedDoc("CR-REPLAY", "cust1"))
      )
      const user = userEvent.setup()
      await reviewExact(user)
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await screen.findByText("We couldn’t confirm the payment was saved")
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await screen.findByText("Saved CR-REPLAY")
      expect(commands).toHaveLength(2)
      expect(commands[1]).toEqual(commands[0])
    }
  )

  it.each([
    { status: 400, code: "validation_failed" },
    { status: 400, code: "unbalanced_journal" },
    { status: 401, code: "unauthenticated" },
    { status: 403, code: "forbidden" },
    { status: 403, code: "csrf_rejected" },
    { status: 404, code: "not_found" },
    { status: 409, code: "conflict" },
    { status: 409, code: "period_closed" },
    { status: 409, code: "version_conflict" },
  ])(
    "allows correction after initial recognized $status/$code rejection only",
    async ({ status, code }) => {
      const { commands } = renderRecovery(async () =>
        json({ error: { code, message: "Current attempt rejected" } }, status)
      )
      const user = userEvent.setup()
      await reviewExact(user)
      await user.click(screen.getByRole("button", { name: "Save payment" }))
      await screen.findByText("Current attempt rejected")
      expect(
        screen.queryByText("We couldn’t confirm the payment was saved")
      ).not.toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: "Back" }))
      await user.clear(screen.getByLabelText("Card terminal QAR"))
      await user.type(screen.getByLabelText("Card terminal QAR"), "551")
      expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("551")
      expect(commands).toHaveLength(1)
    }
  )

  it("rejects invalid historical date before dispatch and leaves draft editable", async () => {
    const { commands } = renderRecovery(
      async () => json(postedDoc("CR-1", "cust1")),
      true
    )
    const user = userEvent.setup()
    await reviewExact(user, true)
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByRole("button", { name: "Back" }))
    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: "2026-02-10" },
    })
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.clear(screen.getByLabelText("Bank transfer QAR"))
    await user.type(screen.getByLabelText("Bank transfer QAR"), "551")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    expect(commands).toEqual([])
    expect(
      screen.queryByText("We couldn’t confirm the payment was saved")
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Bank transfer QAR")).toHaveValue("551")
  })

  it("keeps authoritative success terminal when UI cache handling throws", async () => {
    const { commands, queryClient } = renderRecovery(async () =>
      json(postedDoc("CR-CACHE", "cust1"))
    )
    const user = userEvent.setup()
    await reviewExact(user)
    const cache = vi
      .spyOn(queryClient, "setQueryData")
      .mockImplementation(() => {
        throw new Error("cache failed")
      })
    await user.click(screen.getByRole("button", { name: "Save payment" }))
    await screen.findByText("Saved CR-CACHE")
    expect(
      screen.getByText(
        "Payment saved. Reload the page to see the latest details."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save payment" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText("We couldn’t confirm the payment was saved")
    ).not.toBeInTheDocument()
    expect(commands).toHaveLength(1)
    cache.mockRestore()
  })
})
