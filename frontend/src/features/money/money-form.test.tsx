import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { Wallet01Icon } from "@hugeicons/core-free-icons"

import { MoneyForm, type MoneyFormPayload } from "./money-form"
import type { DocumentView, OpenPeriod, ShopSettings } from "@/lib/types"
import { keys } from "@/lib/query-keys"
import { postReceipt } from "@/lib/api"
import { useBusinessAction } from "@/lib/use-business-action"
import { sessionRuntime } from "@/lib/session-runtime"
import { setShopLocation } from "@/lib/shop-location"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"

const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({ toast: toasts }))

const REFRESH_WARNING =
  "Payment saved. Reload the page to see the latest details."

afterEach(() => {
  vi.unstubAllGlobals()
  setShopLocation(null)
  toasts.success.mockReset()
  toasts.warning.mockReset()
  toasts.error.mockReset()
})

type User = ReturnType<typeof userEvent.setup>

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

function postedReceipt(docNumber: string, partyId: string): DocumentView {
  return { ...postedDoc(docNumber, partyId), original_on_account: "0.00" }
}

const january: OpenPeriod = {
  id: "per1",
  name: "January",
  starts_on: "2026-01-01",
  ends_on: "2026-01-31",
}

const sale = {
  document_id: "sale-1",
  doc_number: "SI-1",
  doc_type: "sale",
  entry_kind: "receivable",
  open_amount: "550.00",
}

function stubFetch(
  openDocs: unknown[] | (() => unknown[]),
  openPeriods?: () => OpenPeriod[],
  salesChannels: unknown[] = []
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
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
      if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
        return json(openPeriods?.() ?? [january])
      if (url.endsWith("/api/cash-sessions")) return json([])
      if (url.endsWith("/api/sales-channels")) return json(salesChannels)
      if (url.includes("/open-documents"))
        return json(typeof openDocs === "function" ? openDocs() : openDocs)
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
}

type Submit = (payload: MoneyFormPayload) => Promise<DocumentView>

function formProps(
  onSubmit: Submit,
  historical: boolean,
  allowCommission = false
) {
  return {
    allowCommission,
    title: "Customer receipt",
    icon: Wallet01Icon,
    partyMode: "customer" as const,
    allowAllocations: true,
    allocateKind: "receivable" as const,
    submitLabel: "Save payment",
    savedMessage: "Payment saved.",
    historicalOperation: historical ? ("customer_receipt" as const) : undefined,
    onSubmit,
  }
}

function renderForm(
  onSubmit: Submit,
  historical = false,
  allowCommission = false
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  // A shop that takes delivery orders: only those have delivery apps.
  if (allowCommission)
    queryClient.setQueryData(keys.settings, {
      capabilities: { delivery: true },
    } as unknown as ShopSettings)
  const onSaved = vi.fn()
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MoneyForm
        {...formProps(onSubmit, historical, allowCommission)}
        onSaved={onSaved}
      />
    </QueryClientProvider>
  )
  return { ...view, queryClient, onSaved }
}

/** The period follows today's date: its row hides once it is chosen. */
async function periodSettled() {
  await waitFor(() =>
    expect(
      screen.queryByRole("combobox", { name: "Accounting period" })
    ).not.toBeInTheDocument()
  )
}

async function chooseCustomer(user: User) {
  await user.click(await screen.findByRole("combobox", { name: "Customer" }))
  await user.click(await screen.findByRole("option", { name: "QA Customer" }))
  await periodSettled()
}

async function chooseSale(user: User, name: RegExp) {
  await user.click(
    screen.getByRole("combobox", { name: "Unpaid invoice or purchase" })
  )
  await user.click(await screen.findByRole("option", { name }))
}

async function pickDate(user: User, iso: string) {
  const trigger = screen.getByRole("button", { name: /^Date/ })
  await waitFor(() => expect(trigger).toBeEnabled())
  await user.click(trigger)
  const day = within(await screen.findByRole("grid"))
    .getAllByRole("button")
    .find((button) => button.dataset.day === iso)
  if (!day) throw new Error(`No calendar day ${iso}`)
  await user.click(day)
}

function save(user: User) {
  return user.click(screen.getByRole("button", { name: "Save payment" }))
}

/** A blocked save keeps its field errors and sends nothing. */
async function expectBlocked(user: User, onSubmit: unknown) {
  await save(user)
  expect(onSubmit).not.toHaveBeenCalled()
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe("MoneyForm one-sheet payment", () => {
  it("opens on one page, marks missing fields and asks for the period only when several hold the date", async () => {
    let openPeriods = [january]
    stubFetch([], () => openPeriods)
    const user = userEvent.setup()
    const onSubmit = vi.fn<Submit>(async () => postedReceipt("CR-1", "cust1"))
    const { queryClient, onSaved } = renderForm(onSubmit, true)
    expect(
      await screen.findByRole("dialog", { name: "Customer receipt" })
    ).toBeInTheDocument()
    await periodSettled()
    expect(screen.getByText("Today")).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Unpaid invoice or purchase" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Continue" })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull()

    await expectBlocked(user, onSubmit)
    expect(await screen.findByText("Choose a customer.")).toBeInTheDocument()
    expect(screen.getByText("Enter a payment above zero.")).toBeInTheDocument()

    await chooseCustomer(user)
    await user.type(screen.getByLabelText("Bank transfer QAR"), "25")
    expect(await screen.findByText("QAR 25.00")).toBeInTheDocument()
    expect(screen.queryByText("Choose a customer.")).not.toBeInTheDocument()
    expect(
      screen.queryByText("Enter a payment above zero.")
    ).not.toBeInTheDocument()

    openPeriods = [
      january,
      { ...january, id: "replacement", name: "Replacement January" },
    ]
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: keys.openPeriods })
    })
    const period = await screen.findByRole("combobox", {
      name: "Accounting period",
    })
    expect(period).toHaveTextContent("Open period")
    await expectBlocked(user, onSubmit)
    expect(
      screen.getByText("Choose an open accounting period.")
    ).toBeInTheDocument()

    await user.click(period)
    await user.click(
      await screen.findByRole("option", { name: /^Replacement January/ })
    )
    await save(user)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]).toEqual([
      {
        idempotency_key: expect.any(String),
        period_id: "replacement",
        party_id: "cust1",
        settlements: [{ method: "bank_transfer", amount: "25.00" }],
        allocations: [],
      },
    ])
    expect(toasts.success).toHaveBeenCalledWith("Payment saved.")
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ doc_number: "CR-1" })
    )
    expect(
      screen.getByRole("combobox", { name: "Customer" })
    ).toHaveTextContent("Choose customer")
    expect(screen.getByLabelText("Bank transfer QAR")).toHaveValue("")
    expect(screen.queryByText("Choose a customer.")).not.toBeInTheDocument()
  })
})

describe("MoneyForm allocation", () => {
  it("uses decimal input and reports a precise reason per allocation or tender failure", async () => {
    stubFetch([sale])
    const user = userEvent.setup()
    const onSubmit = vi.fn<Submit>(async () => postedReceipt("CR-1", "cust1"))
    renderForm(onSubmit)
    await chooseCustomer(user)

    const allocation = screen.getByLabelText("Amount to apply")
    expect(allocation).toHaveAttribute("inputmode", "decimal")

    // An amount without a selected document is never posted.
    await user.type(allocation, "10")
    expect(
      await screen.findByText(
        "Choose the invoice or purchase this amount is for."
      )
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText("Cash QAR"), "10")
    await expectBlocked(user, onSubmit)
    await user.clear(allocation)
    await user.clear(screen.getByLabelText("Cash QAR"))

    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await chooseSale(user, /SI-1 · still owed 550\.00/)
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
      await screen.findByText(/is more than the payment of QAR 550\.00/)
    ).toBeInTheDocument()
    expect(allocation).toHaveAttribute(
      "aria-describedby",
      "customer-receipt-aamt-error"
    )
    expect(allocation).toHaveAccessibleDescription(
      /is more than the payment of QAR 550\.00/
    )
    await expectBlocked(user, onSubmit)

    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(screen.getByLabelText("Cash QAR"), "700")
    expect(
      await screen.findByText(/is more than the QAR 550\.00 still owed on SI-1/)
    ).toBeInTheDocument()
    await expectBlocked(user, onSubmit)

    // Malformed tender never becomes a zero total.
    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(screen.getByLabelText("Cash QAR"), "abc")
    await user.clear(allocation)
    await user.type(allocation, "5")
    expect(
      await screen.findByText(
        "Enter valid payment amounts before applying them."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/payment of 0\.00/)).not.toBeInTheDocument()
    expect(allocation).toHaveAccessibleDescription(
      "Enter valid payment amounts before applying them."
    )
    await expectBlocked(user, onSubmit)
    expect(screen.getByText("Enter a payment above zero.")).toBeInTheDocument()

    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await waitFor(() =>
      expect(
        screen.queryByText("Enter valid payment amounts before applying them.")
      ).not.toBeInTheDocument()
    )
    expect(
      screen.getByText("QAR 100.00 · QAR 5.00 to SI-1")
    ).toBeInTheDocument()
    await save(user)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      allocations: [{ document_id: "sale-1", amount: "5.00" }],
    })
    expect(toasts.success).toHaveBeenCalledWith("Payment saved.")
  })

  it("enforces exact zero, tender and large open caps and posts the exact cap", async () => {
    stubFetch([
      {
        ...sale,
        document_id: "sale-zero",
        doc_number: "SI-ZERO",
        open_amount: "0.00",
      },
      {
        ...sale,
        document_id: "sale-big",
        doc_number: "SI-BIG",
        open_amount: "12345678901234567890.55",
      },
    ])
    const user = userEvent.setup()
    const onSubmit = vi.fn<Submit>(async () => postedReceipt("CR-1", "cust1"))
    renderForm(onSubmit)
    await chooseCustomer(user)

    await user.type(screen.getByLabelText("Cash QAR"), "9007199254740993")
    await chooseSale(user, /SI-ZERO · still owed 0\.00/)
    const allocation = screen.getByLabelText("Amount to apply")
    await user.clear(allocation)
    await user.type(allocation, "5")
    expect(
      await screen.findByText(
        "The amount is more than the QAR 0.00 still owed on SI-ZERO."
      )
    ).toBeInTheDocument()
    await expectBlocked(user, onSubmit)

    await chooseSale(user, /SI-BIG · still owed 12345678901234567890\.55/)
    await user.clear(allocation)
    await user.type(allocation, "9007199254740993.01")
    expect(
      await screen.findByText(
        /is more than the payment of QAR 9,007,199,254,740,993\.00/
      )
    ).toBeInTheDocument()
    await expectBlocked(user, onSubmit)

    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(
      screen.getByLabelText("Cash QAR"),
      "99999999999999999999.99"
    )
    await user.clear(allocation)
    await user.type(allocation, "12345678901234567890.56")
    expect(
      await screen.findByText(
        /is more than the QAR 12,345,678,901,234,567,890\.55 still owed on SI-BIG/
      )
    ).toBeInTheDocument()
    await expectBlocked(user, onSubmit)

    await user.clear(allocation)
    await user.type(allocation, "12345678901234567890.55")
    await waitFor(() =>
      expect(
        screen.queryByText(
          /is more than the QAR 12,345,678,901,234,567,890\.55 still owed on SI-BIG/
        )
      ).not.toBeInTheDocument()
    )
    expect(allocation).not.toHaveAttribute("aria-describedby")
    expect(
      screen.getByText(/QAR 12,345,678,901,234,567,890\.55 to SI-BIG$/)
    ).toBeInTheDocument()
    await save(user)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      allocations: [
        { document_id: "sale-big", amount: "12345678901234567890.55" },
      ],
    })
  })

  it("checks an allocation at a KWD or JPY shop's minor units", async () => {
    // The date fixture's zone, which the transaction date must match.
    setShopLocation({
      country_code: "KW",
      time_zone: "Asia/Qatar",
      base_currency: "KWD",
      money_scale: 3,
    })
    stubFetch([{ ...sale, open_amount: "550.000" }])
    const user = userEvent.setup()
    const onSubmit = vi.fn<Submit>(async () => postedReceipt("CR-1", "cust1"))
    const kuwait = renderForm(onSubmit)
    await chooseCustomer(user)
    await user.type(screen.getByLabelText("Cash KWD"), "1.250")
    await chooseSale(user, /SI-1/)
    const allocation = screen.getByLabelText("Amount to apply")
    await user.clear(allocation)
    await user.type(allocation, "1.2345")
    expect(
      await screen.findByText("Enter an amount with up to 3 decimals.")
    ).toBeInTheDocument()
    await user.clear(allocation)
    await user.type(allocation, "0.000")
    expect(
      await screen.findByText("The amount must be more than zero.")
    ).toBeInTheDocument()
    await user.clear(allocation)
    await user.type(allocation, "1.251")
    expect(
      await screen.findByText(
        "The amount is more than the payment of KWD 1.250."
      )
    ).toBeInTheDocument()
    await expectBlocked(user, onSubmit)
    kuwait.unmount()

    setShopLocation({
      country_code: "JP",
      time_zone: "Asia/Qatar",
      base_currency: "JPY",
      money_scale: 0,
    })
    stubFetch([{ ...sale, open_amount: "550" }])
    renderForm(onSubmit)
    await chooseCustomer(user)
    await chooseSale(user, /SI-1/)
    const yen = screen.getByLabelText("Amount to apply")
    await user.clear(yen)
    await user.type(yen, "1.5")
    expect(await screen.findByText("Enter a whole amount.")).toBeInTheDocument()
    await user.clear(yen)
    await user.type(yen, "0")
    expect(
      await screen.findByText("The amount must be more than zero.")
    ).toBeInTheDocument()
    await expectBlocked(user, onSubmit)
  })

  it("takes a delivery app's commission on its payout and clears payout plus commission", async () => {
    const talabat = {
      id: "ch1",
      name: "Talabat",
      commission_percent: "18.00",
      customer_id: "cust1",
      customer_name: "QA Customer",
      active: false,
      updated_at: "2026-01-01T00:00:00Z",
    }
    stubFetch([sale], undefined, [talabat])
    const user = userEvent.setup()
    const onSubmit = vi.fn<Submit>(async () => postedReceipt("CR-1", "cust1"))
    const app = renderForm(onSubmit, false, true)
    await chooseCustomer(user)
    // A turned-off app still pays out what it owes.
    const commission = await screen.findByLabelText(
      "Commission kept by Talabat"
    )
    await user.type(screen.getByLabelText("Cash QAR"), "82")
    await user.type(commission, "-1")
    expect(
      await screen.findByText("The commission cannot be negative.")
    ).toBeInTheDocument()
    await expectBlocked(user, onSubmit)

    await user.clear(commission)
    await user.type(commission, "18")
    await chooseSale(user, /SI-1/)
    const allocation = screen.getByLabelText("Amount to apply")
    await user.clear(allocation)
    await user.type(allocation, "100.01")
    expect(
      await screen.findByText(
        "The amount is more than the payment and commission of QAR 100.00."
      )
    ).toBeInTheDocument()
    await expectBlocked(user, onSubmit)

    await user.clear(allocation)
    await user.type(allocation, "100")
    expect(
      await screen.findByText(
        "QAR 82.00 + QAR 18.00 commission · QAR 100.00 to SI-1"
      )
    ).toBeInTheDocument()
    await save(user)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      commission_amount: "18.00",
      allocations: [{ document_id: "sale-1", amount: "100.00" }],
    })
    app.unmount()

    // Other payment tasks never offer it.
    renderForm(onSubmit)
    await chooseCustomer(user)
    expect(
      screen.queryByLabelText("Commission kept by Talabat")
    ).not.toBeInTheDocument()
  })

  it("sends a typed Note trimmed and leaves a blank Note out", async () => {
    stubFetch([])
    const user = userEvent.setup()
    const onSubmit = vi.fn<Submit>(async () => postedReceipt("CR-1", "cust1"))
    const first = renderForm(onSubmit)
    await chooseCustomer(user)
    await user.type(screen.getByLabelText("Cash QAR"), "10")
    await user.type(screen.getByLabelText("Note"), "  Paid by his brother ")
    await save(user)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      memo: "Paid by his brother",
    })
    first.unmount()

    renderForm(onSubmit)
    await chooseCustomer(user)
    await user.type(screen.getByLabelText("Cash QAR"), "10")
    await user.type(screen.getByLabelText("Note"), "   ")
    await save(user)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2))
    expect(onSubmit.mock.calls[1]?.[0]).not.toHaveProperty("memo")
  })

  it("drops a refetch-removed document and reports late refresh failures only on their own posted attempt", async () => {
    let rows: unknown[] = [sale]
    stubFetch(() => rows)
    const user = userEvent.setup()
    let saves = 0
    const onSubmit = vi.fn<Submit>(async () => {
      saves += 1
      return postedReceipt(`CR-${saves}`, "cust1")
    })
    const { queryClient } = renderForm(onSubmit)
    await chooseCustomer(user)

    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await chooseSale(user, /SI-1 · still owed 550\.00/)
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
        screen.getByRole("combobox", { name: "Unpaid invoice or purchase" })
      ).not.toHaveTextContent("SI-1")
    )
    expect(allocation).toHaveValue("")
    expect(screen.queryByText(/open 0\.00/)).not.toBeInTheDocument()
    expect(screen.queryByText(/sale-1/)).not.toBeInTheDocument()
    expect(screen.getByText("QAR 550.00")).toBeInTheDocument()

    const rejectRefreshes: ((reason: Error) => void)[] = []
    const invalidate = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockImplementation(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectRefreshes.push(reject)
          })
      )
    await save(user)
    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith("Payment saved.")
    )
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ allocations: [] })
    expect(rejectRefreshes.length).toBeGreaterThan(1)

    await act(async () => {
      rejectRefreshes.shift()?.(new Error("refresh failed"))
    })
    expect(toasts.warning).toHaveBeenCalledWith(REFRESH_WARNING)
    const warnings = toasts.warning.mock.calls.length

    // A second payment owns later reports; the first one's stay quiet.
    const firstBatch = rejectRefreshes.splice(0)
    await chooseCustomer(user)
    await user.type(screen.getByLabelText("Cash QAR"), "20")
    await save(user)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2))
    expect(onSubmit.mock.calls[1]?.[0].idempotency_key).not.toBe(
      onSubmit.mock.calls[0]?.[0].idempotency_key
    )
    await act(async () => {
      for (const reject of firstBatch) reject(new Error("refresh failed"))
    })
    expect(toasts.warning).toHaveBeenCalledTimes(warnings)
    await act(async () => {
      rejectRefreshes.shift()?.(new Error("refresh failed"))
    })
    expect(toasts.warning).toHaveBeenCalledTimes(warnings + 1)
    invalidate.mockRestore()
  })
})

describe("MoneyForm task lifetime", () => {
  it("does not leak one customer task's draft into another", async () => {
    stubFetch([sale])
    const user = userEvent.setup()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const props = formProps(vi.fn(), false)
    const view = render(
      <QueryClientProvider client={queryClient}>
        <MoneyForm key="customer-payment" {...props} />
      </QueryClientProvider>
    )
    await chooseCustomer(user)
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    expect(screen.getByText("QAR 100.00")).toBeInTheDocument()

    view.rerender(
      <QueryClientProvider client={queryClient}>
        <MoneyForm key="customer-deposit" {...props} title="Take deposit" />
      </QueryClientProvider>
    )
    expect(
      await screen.findByRole("dialog", { name: "Take deposit" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("")
    expect(
      screen.getByRole("combobox", { name: "Customer" })
    ).toHaveTextContent("Choose customer")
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
    let documentRows = [sale]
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
        if (url.pathname === "/api/periods/open") return json([january])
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
    const onSaved = vi.fn()
    function Standalone() {
      const businessAction = useBusinessAction()
      return (
        <MoneyForm
          {...formProps(
            (payload) => businessAction(() => postReceipt(payload)),
            historical
          )}
          onSaved={onSaved}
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
      onSaved,
      removePrerequisites: () => {
        partyRows = []
        documentRows = []
      },
    }
  }

  async function fillExact(user: User, historical = false) {
    await chooseCustomer(user)
    if (historical) {
      await pickDate(user, "2026-01-10")
      await user.type(
        await screen.findByLabelText("Reason for earlier date"),
        "Late bank record"
      )
    }
    await user.type(
      screen.getByLabelText(
        historical ? "Bank transfer QAR" : "Card terminal QAR"
      ),
      "550.00"
    )
    if (!historical)
      await user.type(screen.getByLabelText("Terminal reference"), "T-EXACT")
    await chooseSale(user, /SI-1 · still owed 550\.00/)
    await user.clear(screen.getByLabelText("Amount to apply"))
    await user.type(screen.getByLabelText("Amount to apply"), "5.01")
    expect(
      await screen.findByText("QAR 550.00 · QAR 5.01 to SI-1")
    ).toBeInTheDocument()
  }

  function expectLocked() {
    expect(
      screen.getByText("We couldn’t confirm the payment was saved")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Amount to apply")).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Close" })
    ).not.toBeInTheDocument()
  }

  function unknownResponse(kind: string) {
    if (kind === "transport")
      return Promise.reject(new Error("connection lost"))
    if (kind === "empty success")
      return Promise.resolve(new Response("", { status: 200 }))
    if (kind === "409")
      return Promise.resolve(
        json(
          {
            error: {
              code: "idempotency_mismatch",
              message: "Uncertain conflict",
            },
          },
          409
        )
      )
    return Promise.resolve(
      json(
        { error: { code: "internal", message: "write failed" } },
        Number(kind)
      )
    )
  }

  it.each(["503", "empty success", "409"])(
    "locks while saving, freezes a %s outcome and retries the identical card command",
    async (kind) => {
      const gate = deferred<void>()
      const { commands, queryClient, removePrerequisites, onSaved } =
        renderRecovery(async (attempt) =>
          attempt === 1
            ? gate.promise.then(() => unknownResponse(kind))
            : json(postedDoc("CR-1", "cust1"))
        )
      const user = userEvent.setup()
      await fillExact(user)
      await save(user)
      const saving = await screen.findByRole("button", { name: /Saving/ })
      expect(saving).toBeDisabled()
      expect(screen.getByLabelText("Card terminal QAR")).toBeDisabled()
      expect(
        screen.queryByRole("button", { name: "Close" })
      ).not.toBeInTheDocument()
      await user.click(saving)
      expect(commands).toHaveLength(1)

      gate.resolve()
      await screen.findByText("We couldn’t confirm the payment was saved")
      expect(
        screen.queryByRole("button", { name: /Saving/ })
      ).not.toBeInTheDocument()
      expectLocked()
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
        screen.getByText("QAR 550.00 · QAR 5.01 to SI-1")
      ).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Save payment" })).toBeEnabled()
      await save(user)
      await waitFor(() =>
        expect(onSaved).toHaveBeenCalledWith(
          expect.objectContaining({ doc_number: "CR-1" })
        )
      )
      expect(toasts.success).toHaveBeenCalledWith("Payment saved.")
      expect(commands).toHaveLength(2)
      expect(commands[1]).toEqual(commands[0])
    }
  )

  it("asks why a date is earlier, then keeps the unknown historical command after a later rejection", async () => {
    const { commands, queryClient, removePrerequisites, onSaved } =
      renderRecovery(
        async (attempt) =>
          attempt === 1
            ? unknownResponse("transport")
            : attempt === 2
              ? json(
                  {
                    error: {
                      code: "period_closed",
                      message: "Current attempt rejected",
                    },
                  },
                  409
                )
              : json(postedDoc("CR-HIST", "cust1")),
        true
      )
    const user = userEvent.setup()
    await chooseCustomer(user)
    await pickDate(user, "2026-01-10")
    await user.type(screen.getByLabelText("Bank transfer QAR"), "550.00")
    await save(user)
    expect(
      await screen.findByText("Explain why this date is earlier.")
    ).toBeInTheDocument()
    expect(commands).toEqual([])
    expect(screen.getByLabelText("Bank transfer QAR")).toBeEnabled()
    expect(screen.getByLabelText("Bank transfer QAR")).toHaveValue("550.00")

    await user.type(
      screen.getByLabelText("Reason for earlier date"),
      "Late bank record"
    )
    await chooseSale(user, /SI-1 · still owed 550\.00/)
    await user.clear(screen.getByLabelText("Amount to apply"))
    await user.type(screen.getByLabelText("Amount to apply"), "5.01")
    expect(
      await screen.findByText("QAR 550.00 · QAR 5.01 to SI-1")
    ).toBeInTheDocument()
    await save(user)
    await screen.findByText("We couldn’t confirm the payment was saved")
    removePrerequisites()
    await act(async () => {
      await queryClient.invalidateQueries()
    })
    await save(user)
    await screen.findByText("Current attempt rejected")
    expectLocked()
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
    expect(onSaved).not.toHaveBeenCalled()
    await save(user)
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith(
        expect.objectContaining({ doc_number: "CR-HIST" })
      )
    )
    expect(commands[2]).toEqual(commands[0])
  })

  it("allows correction after a recognized rejection and keeps a later success final when the cache throws", async () => {
    const { commands, queryClient, onSaved } = renderRecovery(async (attempt) =>
      attempt === 1
        ? json(
            {
              error: {
                code: "validation_failed",
                message: "Current attempt rejected",
              },
            },
            400
          )
        : json(postedDoc("CR-CACHE", "cust1"))
    )
    const user = userEvent.setup()
    await fillExact(user)
    await save(user)
    await screen.findByText("Current attempt rejected")
    expect(
      screen.queryByText("We couldn’t confirm the payment was saved")
    ).not.toBeInTheDocument()
    await user.clear(screen.getByLabelText("Card terminal QAR"))
    await user.type(screen.getByLabelText("Card terminal QAR"), "551")
    expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("551")
    expect(commands).toHaveLength(1)

    const cache = vi
      .spyOn(queryClient, "setQueryData")
      .mockImplementation(() => {
        throw new Error("cache failed")
      })
    await save(user)
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith(
        expect.objectContaining({ doc_number: "CR-CACHE" })
      )
    )
    expect(commands).toHaveLength(2)
    expect(commands[1]?.settlements[0]).toMatchObject({ amount: "551.00" })
    expect(toasts.warning).toHaveBeenCalledWith(REFRESH_WARNING)
    expect(
      screen.queryByText("We couldn’t confirm the payment was saved")
    ).not.toBeInTheDocument()
    cache.mockRestore()
  })
})
