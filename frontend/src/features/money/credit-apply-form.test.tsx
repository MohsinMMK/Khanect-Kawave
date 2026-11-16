import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { Wallet01Icon } from "@hugeicons/core-free-icons"

import { CreditApplyForm } from "./credit-apply-form"
import { postAdvanceApplication, postDepositApplication } from "@/lib/api"
import type { CreditApplicationRequest, DocumentView } from "@/lib/types"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const applied = {
  id: "apply-1",
  doc_type: "customer_receipt",
  status: "posted",
  doc_number: "CDA-1",
  period_id: "per1",
  party_id: "party1",
  originating_document_id: "dep-1",
  linked_document_id: null,
  currency: "QAR",
  memo: "",
  offset_amount: null,
  posted_at: "2026-01-15T00:00:00Z",
  journal_id: "j1",
  source: "deposit_apply",
  tax_status: "not_configured",
  tax_applied: false,
  lines: [],
  journal_lines: [],
  settlements: [],
} as unknown as DocumentView

/**
 * Answers the form's reads; `posted` records each POST body by path, and
 * `answerPost` answers each POST by its index (a throw is a lost answer).
 */
function stubFetch(
  openDocuments: Record<string, unknown[]>,
  answerPost: (index: number) => Response = () => json(applied, 201)
) {
  const posted: { path: string; body: unknown }[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      if (init?.method === "POST") {
        posted.push({
          path: new URL(url, "http://shop.test").pathname,
          body: JSON.parse(init.body as string) as unknown,
        })
        return answerPost(posted.length - 1)
      }
      if (url.endsWith("/api/parties"))
        return json([
          {
            id: "party1",
            display_name: "Credit Holder",
            is_customer: true,
            is_supplier: true,
            notes: "",
            is_active: true,
          },
        ])
      if (url.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-01-15"))
      if (url.endsWith("/api/periods/open") || url.endsWith("/api/periods"))
        return json([
          {
            id: "per1",
            name: "January",
            starts_on: "2026-01-01",
            ends_on: "2026-01-31",
          },
        ])
      const kind = new URL(url, "http://shop.test").searchParams.get(
        "entry_kind"
      )
      if (url.includes("/open-documents") && kind)
        return json(openDocuments[kind] ?? [])
      return json({ error: { code: "not_found", message: url } }, 404)
    })
  )
  return posted
}

function renderForm(
  side: "customer" | "supplier",
  onSubmit: (payload: CreditApplicationRequest) => Promise<DocumentView>
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const onSaved = vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <CreditApplyForm
        title={side === "customer" ? "Use customer credit" : "Use advance"}
        icon={Wallet01Icon}
        side={side}
        submitLabel={side === "customer" ? "Use credit" : "Use advance"}
        savedMessage="Credit used."
        onSubmit={onSubmit}
        onSaved={onSaved}
      />
    </QueryClientProvider>
  )
  return { onSaved }
}

/** One customer deposit of 30.00 against one invoice still owing 100.00. */
const customerCredit = {
  customer_deposit: [
    {
      document_id: "dep-1",
      doc_number: "CD-1",
      doc_type: "customer_deposit",
      entry_kind: "customer_deposit",
      open_amount: "30.00",
    },
  ],
  receivable: [
    {
      document_id: "sale-1",
      doc_number: "SI-1",
      doc_type: "sale",
      entry_kind: "receivable",
      open_amount: "100.00",
    },
  ],
}

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: string,
  option: RegExp
) {
  await user.click(await screen.findByRole("combobox", { name: combobox }))
  await user.click(await screen.findByRole("option", { name: option }))
}

describe("CreditApplyForm", () => {
  it("shows the customer's credit, defaults to what both allow and posts the application", async () => {
    const posted = stubFetch({
      customer_deposit: [
        {
          document_id: "dep-1",
          doc_number: "CD-1",
          doc_type: "customer_deposit",
          entry_kind: "customer_deposit",
          open_amount: "30.00",
        },
        {
          document_id: "cn-1",
          doc_number: "CN-1",
          doc_type: "credit_note",
          entry_kind: "customer_deposit",
          open_amount: "50.00",
        },
      ],
      receivable: [
        {
          document_id: "sale-1",
          doc_number: "SI-1",
          doc_type: "sale",
          entry_kind: "receivable",
          open_amount: "100.00",
        },
      ],
    })
    const user = userEvent.setup()
    const onSubmit = vi.fn((payload: CreditApplicationRequest) =>
      postDepositApplication(payload)
    )
    const { onSaved } = renderForm("customer", onSubmit)

    await choose(user, "Customer", /Credit Holder/)
    expect(
      await screen.findByText((_, element) =>
        Boolean(
          element?.tagName === "OUTPUT" &&
          /80\.00/.test(element.textContent ?? "")
        )
      )
    ).toBeInTheDocument()
    await choose(user, "Unpaid invoice", /SI-1/)
    expect(screen.getByRole("textbox", { name: "Amount to use" })).toHaveValue(
      "80.00"
    )

    await user.click(screen.getByRole("button", { name: "Use credit" }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      period_id: "per1",
      party_id: "party1",
      allocations: [{ document_id: "sale-1", amount: "80.00" }],
      idempotency_key: expect.any(String),
    })
    expect(posted).toEqual([
      {
        path: "/api/deposits/applications",
        body: onSubmit.mock.calls[0]?.[0],
      },
    ])
  })

  it("caps a supplier advance at what is still owed and refuses more than the advance", async () => {
    const posted = stubFetch({
      supplier_advance: [
        {
          document_id: "adv-1",
          doc_number: "SA-1",
          doc_type: "supplier_advance",
          entry_kind: "supplier_advance",
          open_amount: "60.00",
        },
      ],
      payable: [
        {
          document_id: "bill-1",
          doc_number: "PI-1",
          doc_type: "purchase",
          entry_kind: "payable",
          open_amount: "40.00",
        },
        {
          document_id: "bill-2",
          doc_number: "PI-2",
          doc_type: "purchase",
          entry_kind: "payable",
          open_amount: "90.00",
        },
      ],
    })
    const user = userEvent.setup()
    const onSubmit = vi.fn((payload: CreditApplicationRequest) =>
      postAdvanceApplication(payload)
    )
    const { onSaved } = renderForm("supplier", onSubmit)

    await choose(user, "Supplier", /Credit Holder/)
    await choose(user, "Unpaid purchase", /PI-1/)
    const amount = screen.getByRole("textbox", { name: "Amount to use" })
    expect(amount).toHaveValue("40.00")

    await choose(user, "Unpaid purchase", /PI-2/)
    expect(amount).toHaveValue("60.00")
    await user.clear(amount)
    await user.type(amount, "70")
    expect(await screen.findByText(/is available\./)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Use advance" }))
    expect(onSubmit).not.toHaveBeenCalled()

    await user.clear(amount)
    await user.type(amount, "60")
    await user.click(screen.getByRole("button", { name: "Use advance" }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(posted).toEqual([
      {
        path: "/api/advances/applications",
        body: {
          period_id: "per1",
          party_id: "party1",
          allocations: [{ document_id: "bill-2", amount: "60.00" }],
          idempotency_key: expect.any(String),
        },
      },
    ])
  })

  it("shows what is still owed as money and retries a lost answer with the same key", async () => {
    const posted = stubFetch(customerCredit, (index) => {
      if (index === 0) throw new TypeError("lost response")
      return json(applied, 201)
    })
    const user = userEvent.setup()
    const onSubmit = vi.fn((payload: CreditApplicationRequest) =>
      postDepositApplication(payload)
    )
    const { onSaved } = renderForm("customer", onSubmit)

    await choose(user, "Customer", /Credit Holder/)
    await choose(user, "Unpaid invoice", /SI-1 · still owed QAR 100\.00/)
    await user.click(screen.getByRole("button", { name: "Use credit" }))
    expect(
      await screen.findByText("We couldn’t confirm the credit was used")
    ).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
    expect(
      screen.getByRole("textbox", { name: "Amount to use" })
    ).toBeDisabled()

    await user.click(screen.getByRole("button", { name: "Use credit" }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(posted).toHaveLength(2)
    expect(posted[0]?.body).toEqual({
      period_id: "per1",
      party_id: "party1",
      allocations: [{ document_id: "sale-1", amount: "30.00" }],
      idempotency_key: expect.stringMatching(/^ca-/),
    })
    expect(posted[1]).toEqual(posted[0])
  })

  it("unlocks the form when the server refuses the credit", async () => {
    const posted = stubFetch(customerCredit, () =>
      json(
        {
          error: {
            code: "conflict",
            message: "That invoice changed. Choose it again.",
          },
        },
        409
      )
    )
    const user = userEvent.setup()
    const onSubmit = vi.fn((payload: CreditApplicationRequest) =>
      postDepositApplication(payload)
    )
    const { onSaved } = renderForm("customer", onSubmit)

    await choose(user, "Customer", /Credit Holder/)
    await choose(user, "Unpaid invoice", /SI-1/)
    await user.click(screen.getByRole("button", { name: "Use credit" }))
    expect(await screen.findByText("Not saved")).toBeInTheDocument()
    expect(
      screen.getByText("That invoice changed. Choose it again.")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("We couldn’t confirm the credit was used")
    ).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Amount to use" })).toBeEnabled()
    expect(onSaved).not.toHaveBeenCalled()
    expect(posted).toHaveLength(1)
  })
})
