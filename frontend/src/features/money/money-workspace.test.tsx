import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { SessionWorkspaceBoundary } from "@/lib/session-workspace"
import { BusinessScopeChangedError } from "@/lib/business-scope"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  Children,
  isValidElement,
  useEffect,
  type ComponentProps,
  type ReactNode,
} from "react"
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
import type { MoneyFormPayload, MoneyFormProps } from "./money-form"
import { SidebarProvider } from "@/components/ui/sidebar"
import { SettlementFields } from "@/components/settlement-fields"

let observedMoneySubmit: MoneyFormProps["onSubmit"] | null = null

function getObservedMoneySubmit(): MoneyFormProps["onSubmit"] {
  const submit = observedMoneySubmit
  if (!submit) throw new Error("No committed Money submit callback observed.")
  return submit
}

let observedPaymentDraft: {
  settlement: unknown
  allocationDocumentId: unknown
  allocationAmount: unknown
} | null = null

vi.mock("@/components/step-flow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/step-flow")>()
  function ObservedStepFlow(props: ComponentProps<typeof actual.StepFlow>) {
    useEffect(() => {
      if (props.steps[0]?.title !== "Choose customer") return
      // Inactive panels are intentionally unmounted. Observe the public child
      // element props, before any party setter can clear allocation, without
      // mounting hidden panels or bypassing the real flow's navigation guards.
      const draft = {
        settlement: undefined as unknown,
        allocationDocumentId: undefined as unknown,
        allocationAmount: undefined as unknown,
      }
      function inspect(children: ReactNode) {
        Children.forEach(children, (child) => {
          if (
            !isValidElement<{
              children?: ReactNode
              id?: string
              value?: unknown
            }>(child)
          )
            return
          if (child.type === SettlementFields)
            draft.settlement = child.props.value
          if (child.props.id?.endsWith("-adoc"))
            draft.allocationDocumentId = child.props.value
          if (child.props.id?.endsWith("-aamt"))
            draft.allocationAmount = child.props.value
          inspect(child.props.children)
        })
      }
      inspect(props.children)
      observedPaymentDraft = draft
    }, [props.children, props.steps])
    return <actual.StepFlow {...props} />
  }
  return { ...actual, StepFlow: ObservedStepFlow }
})

vi.mock("./money-form", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./money-form")>()
  // Transparent observer: delegates everything unchanged to the real host
  // so the suite exercises the actual Money task composition and fence.
  function ObservedMoneyFormTaskHost(
    props: MoneyFormProps & { children: ReactNode }
  ) {
    useEffect(() => {
      if (!observedMoneySubmit) observedMoneySubmit = props.onSubmit
    }, [props.onSubmit])
    return <actual.MoneyFormTaskHost {...props} />
  }
  return { ...actual, MoneyFormTaskHost: ObservedMoneyFormTaskHost }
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

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const expenseAccount = {
  id: "acc-opex",
  code: "6100",
  name: "Operating expense",
  nature: "expense",
  report_group: "operating_expense",
  account_purpose: "opex",
  is_control: false,
  manual_posting_allowed: true,
  is_system: true,
  is_active: true,
}

const utilitiesAccount = {
  id: "acc-util",
  code: "6110",
  name: "Utilities",
  nature: "expense",
  report_group: "operating_expense",
  account_purpose: "utilities",
  is_control: false,
  manual_posting_allowed: true,
  is_system: false,
  is_active: true,
}

type MoneyWorkspaceProps = NonNullable<ComponentProps<typeof MoneyWorkspace>>

function renderMoney(initialTab?: MoneyWorkspaceProps["initialTab"]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <SidebarProvider>
          <MoneyWorkspace initialTab={initialTab} />
        </SidebarProvider>
      </QueryClientProvider>
    ),
  }
}

const viewportListeners = new Set<() => void>()
let viewportWidth = 1440
let viewportInstalled = false
let originalMatchMedia: typeof window.matchMedia | undefined
let originalInnerWidth: PropertyDescriptor | undefined

function setViewportWidth(width: number) {
  viewportWidth = width
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  })
}

function installViewport(width = 1440) {
  if (!viewportInstalled) {
    originalMatchMedia = window.matchMedia
    originalInnerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth")
    viewportInstalled = true
  }
  viewportListeners.clear()
  const matchMedia: typeof window.matchMedia = (
    query: string
  ): MediaQueryList => {
    type ViewportListener =
      | EventListenerOrEventListenerObject
      | ((this: MediaQueryList, event: MediaQueryListEvent) => void)
    const listeners = new Map<ViewportListener, () => void>()
    const addListener = (listener: ViewportListener | null) => {
      if (!listener || listeners.has(listener)) return
      const notify = () => {
        const event: MediaQueryListEvent = Object.assign(new Event("change"), {
          matches: mediaQueryList.matches,
          media: query,
        })
        if (typeof listener === "function") listener.call(mediaQueryList, event)
        else listener.handleEvent(event)
      }
      listeners.set(listener, notify)
      viewportListeners.add(notify)
    }
    const removeListener = (listener: ViewportListener | null) => {
      if (!listener) return
      const notify = listeners.get(listener)
      if (notify) viewportListeners.delete(notify)
      listeners.delete(listener)
    }
    const mediaQueryList: MediaQueryList = {
      get matches() {
        const maxWidth = query.match(/max-width:\s*(\d+)px/)
        return maxWidth ? viewportWidth <= Number(maxWidth[1]) : false
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: ViewportListener | null) => {
        addListener(listener)
      },
      removeEventListener: (
        _type: string,
        listener: ViewportListener | null
      ) => {
        removeListener(listener)
      },
      addListener,
      removeListener,
      dispatchEvent: () => false,
    }
    return mediaQueryList
  }
  window.matchMedia = matchMedia
  setViewportWidth(width)
}

async function resizeViewport(width: number) {
  setViewportWidth(width)
  await act(async () => {
    viewportListeners.forEach((listener) => listener())
  })
}

function restoreViewport() {
  if (!viewportInstalled) return
  viewportInstalled = false
  viewportListeners.clear()
  if (originalMatchMedia) window.matchMedia = originalMatchMedia
  if (originalInnerWidth) {
    Object.defineProperty(window, "innerWidth", originalInnerWidth)
  } else {
    Reflect.deleteProperty(window, "innerWidth")
  }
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

describe("MoneyWorkspace", () => {
  it("protects an edited mobile drawer and clears a discarded expense", async () => {
    vi.stubGlobal("innerWidth", 390)
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([]))
    )
    const user = userEvent.setup()
    renderMoney()
    await user.click(screen.getByRole("button", { name: /^Record expense/ }))
    expect(screen.getByRole("dialog", { name: "Record expense" })).toBeVisible()
    await user.type(screen.getByLabelText("Amount"), "25")
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.getByRole("alertdialog")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(screen.getByLabelText("Amount")).toHaveValue("25")
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.click(screen.getByRole("button", { name: "Discard" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: /^Record expense/ }))
    expect(screen.getByLabelText("Amount")).toHaveValue("")
  })

  it("shows all action groups without tabs on mobile and retains search", async () => {
    vi.stubGlobal("innerWidth", 390)
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json([]))
    )
    const user = userEvent.setup()
    renderMoney()
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(screen.queryByRole("tabpanel")).not.toBeInTheDocument()
    for (const name of ["Receive money", "Send money", "Till and clearing"]) {
      expect(screen.getByRole("heading", { name })).toBeVisible()
    }
    await user.type(
      screen.getByRole("searchbox", { name: "Search money actions" }),
      "supplier"
    )
    expect(screen.getByRole("button", { name: /^Pay supplier/ })).toBeVisible()
    expect(
      screen.getByRole("button", { name: /^Receive supplier advance refund/ })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: /^Cash shift/ })
    ).not.toBeInTheDocument()
  })

  it("searches available actions across directions and restores row focus", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/accounts")) return json([expenseAccount])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney()

    const directory = screen.getByRole("region", { name: "Money actions" })
    expect(directory).toHaveClass("w-full", "min-w-0")
    expect(directory).not.toHaveClass("max-w-5xl")

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Receive customer payment/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Pay supplier/ })
    ).toBeInTheDocument()

    const search = screen.getByRole("searchbox", {
      name: "Search money actions",
    })
    await user.type(search, "supplier")
    expect(
      screen.getByRole("button", { name: /Receive supplier advance refund/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Pay supplier/ })
    ).toBeInTheDocument()

    await user.clear(search)
    const deposit = screen.getByRole("button", {
      name: /Take customer deposit/,
    })
    await user.click(deposit)
    expect(
      screen.getByRole("heading", { name: "Take customer deposit" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Choose customer" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Deposit refund" })
    ).not.toBeInTheDocument()
    expect(screen.queryAllByRole("tab")).toHaveLength(0)

    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(
      screen.getByRole("button", { name: /Take customer deposit/ })
    ).toHaveFocus()

    await user.type(
      screen.getByRole("searchbox", { name: "Search money actions" }),
      "not a real task"
    )
    expect(
      screen.getByRole("heading", { name: "No matching money actions" })
    ).toBeInTheDocument()
  })

  it("keeps legacy task deep links working", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/parties")) return json([])
        return json([])
      })
    )

    renderMoney("payment")
    expect(
      await screen.findByRole("heading", { name: "Pay supplier" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Choose supplier" })
    ).toBeInTheDocument()
  })

  it("blocks return while a receipt is posting and ends on explicit completion", async () => {
    let resolveReceipt: ((response: Response) => void) | undefined
    const pendingReceipt = new Promise<Response>((resolve) => {
      resolveReceipt = resolve
    })
    const receiptPosts: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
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
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open")) {
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        }
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.includes("/open-documents")) return json([])
        if (url.endsWith("/api/receipts") && init?.method === "POST") {
          receiptPosts.push(url)
          return pendingReceipt
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney()

    await user.click(
      await screen.findByRole("button", { name: /Receive customer payment/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(await screen.findByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))

    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
    await user.keyboard("{Escape}")
    expect(
      screen.getByRole("heading", { name: "Receive customer payment" })
    ).toBeInTheDocument()

    resolveReceipt?.(
      json({
        id: "cr-pending",
        doc_type: "customer_receipt",
        status: "posted",
        doc_number: "CR-PENDING",
        period_id: "per1",
        party_id: "cust1",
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
      })
    )

    expect(await screen.findByText("Posted CR-PENDING")).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Close" })).toBeEnabled()
    )
    expect(
      screen.queryByRole("button", { name: "Post receipt" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Start another" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(
      screen.getByRole("button", { name: /Receive customer payment/ })
    ).toHaveFocus()
  })

  it("exposes only the selected cash workflow to assistive technology", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/cash-sessions")) {
          return json([
            {
              id: "cash1",
              status: "open",
              opened_by_user_id: "u1",
              opened_at: "2026-01-01T08:00:00Z",
              closed_at: null,
              opening_cash: "100.00",
              closing_cash: null,
              expected_cash: "100.00",
              variance_amount: null,
              notes: null,
            },
          ])
        }
        if (url.endsWith("/api/parties")) return json([])
        return json([])
      })
    )

    renderMoney("cash-movement")
    expect(
      await screen.findByRole("heading", { name: "Cash movement" })
    ).toBeInTheDocument()
    expect(screen.queryAllByRole("tab")).toHaveLength(0)
    expect(
      screen.queryByRole("heading", { name: "Close till" })
    ).not.toBeInTheDocument()
  })

  it("shows pending counts and source-backed clearing in daily reconciliation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/cash-sessions")) {
          return json([
            {
              id: "cash1",
              status: "open",
              opened_by_user_id: "u1",
              opened_at: "2026-01-01T08:00:00Z",
              closed_at: null,
              opening_cash: "100.00",
              counted_cash: null,
              expected_cash: null,
              variance_amount: null,
              notes: "",
            },
          ])
        }
        if (url.endsWith("/api/cash-sessions/cash1/reconciliation")) {
          return json({
            session_id: "cash1",
            session_status: "open",
            opened_by_user_id: "u1",
            opening_cash: "100.00",
            cash_movements_in: "20.00",
            cash_movements_out: "5.00",
            cash_settlements_in: "50.00",
            cash_settlements_out: "25.00",
            expected_cash: "140.00",
            counted_cash: { status: "pending", amount: null },
            variance: { status: "pending", amount: null },
            card_collected: { status: "available", amount: "25.00" },
            card_settled: { status: "available", amount: "10.00" },
            card_outstanding: { status: "available", amount: "15.00" },
            card_scope: "shop_all_posted_history",
            sources: [],
            card_sources: [],
            correction_policy: "Investigate source documents first.",
          })
        }
        return json([])
      })
    )

    renderMoney("cash-shift")
    expect(
      await screen.findByRole("heading", { name: "Daily reconciliation" })
    ).toBeInTheDocument()
    expect(screen.getByText("Expected cash").parentElement).toHaveTextContent(
      "140.00"
    )
    expect(screen.getByText("Manual cash in").parentElement).toHaveTextContent(
      "20.00"
    )
    expect(screen.getByText("Manual cash out").parentElement).toHaveTextContent(
      "5.00"
    )
    expect(
      screen.getByText("Settlement cash in").parentElement
    ).toHaveTextContent("50.00")
    expect(
      screen.getByText("Settlement cash out").parentElement
    ).toHaveTextContent("25.00")
    expect(screen.getAllByText("Pending")).toHaveLength(2)
    expect(screen.getByText("Outstanding").parentElement).toHaveTextContent(
      "15.00"
    )
    expect(screen.getByText(/separate from this till/)).toBeInTheDocument()
    expect(
      screen.getByText(/does not close the accounting period/)
    ).toBeInTheDocument()
  })

  it("shows current due amounts and switches to the protected supplier queue", async () => {
    const requestedUrls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        requestedUrls.push(url)
        if (url.includes("/api/due-queue?entry_kind=receivable")) {
          return json([
            {
              document_id: "sale1",
              doc_number: "SI-1",
              doc_type: "sale",
              party_id: "customer1",
              party_name: "Aisha",
              entry_kind: "receivable",
              posted_at: "2026-01-01T08:00:00Z",
              due_on: "2026-01-31",
              due_status: "overdue",
              payment_terms_days_snapshot: 30,
              payment_terms_snapshot_source: "captured_at_posting",
              original_amount: "100.00",
              open_amount: "60.00",
            },
          ])
        }
        if (url.includes("/api/due-queue?entry_kind=payable")) return json([])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney("due-queue")

    expect(await screen.findByText("SI-1")).toBeInTheDocument()
    expect(screen.getByText("Aisha")).toBeInTheDocument()
    expect(screen.getByText("SI-1").closest("tr")).toHaveTextContent("60.00")
    await user.click(screen.getByRole("button", { name: "Supplier due" }))
    await waitFor(() =>
      expect(
        requestedUrls.some((url) => url.includes("entry_kind=payable"))
      ).toBe(true)
    )
    expect(
      screen.getByRole("button", { name: "Supplier due" })
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("lets books users rename an expense category without changing posted history", async () => {
    const category = {
      id: "cat-utilities",
      name: "Utilities",
      account_id: utilitiesAccount.id,
      account_code: utilitiesAccount.code,
      account_name: utilitiesAccount.name,
      is_active: true,
    }
    let updateBody: Record<string, unknown> | undefined
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/accounts")) return json([utilitiesAccount])
        if (url.includes("/api/expense-categories?include_inactive=true")) {
          return json([category])
        }
        if (url.endsWith(`/api/expense-categories/${category.id}`)) {
          if (typeof init?.body !== "string") {
            throw new Error("expected serialized category body")
          }
          updateBody = JSON.parse(init.body) as Record<string, unknown>
          return json({ ...category, name: updateBody.name })
        }
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney("expense-categories")

    expect(await screen.findByText("Utilities")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Edit" }))
    const name = screen.getByRole("textbox", { name: "Name" })
    await user.clear(name)
    await user.type(name, "Shop utilities")
    await user.click(screen.getByRole("button", { name: "Save category" }))

    await waitFor(() =>
      expect(updateBody).toEqual({
        name: "Shop utilities",
        account_id: utilitiesAccount.id,
      })
    )
    expect(
      screen.getByText(/Posted expenses stay unchanged/)
    ).toBeInTheDocument()
  })

  it("retries expense with the same key then rotates after success", async () => {
    const keys: string[] = []
    let expensePosts = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/accounts"))
          return json([expenseAccount, utilitiesAccount])
        if (url.endsWith("/api/expenses") && init?.method === "POST") {
          expensePosts += 1
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as { idempotency_key: string; account_id: string | null }
          keys.push(body.idempotency_key)
          if (expensePosts === 1) {
            return json(
              { error: { code: "internal", message: "write failed" } },
              500
            )
          }
          return json({
            id: `ex-${expensePosts}`,
            doc_type: "expense",
            status: "posted",
            doc_number: `EX-${expensePosts}`,
            period_id: null,
            party_id: null,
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
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Record expense/ })
    )
    expect(await screen.findByLabelText("Expense account")).toBeInTheDocument()
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Amount"), "100")
    await user.click(screen.getByLabelText("Expense account"))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const post = screen.getByRole("button", { name: "Post expense" })
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(1))
    await user.click(post)
    await waitFor(() => expect(keys).toHaveLength(2))
    expect(await screen.findByText("Expense posted")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Post expense" })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Start another" }))
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Amount"), "100")
    await user.click(screen.getByLabelText("Expense account"))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Post expense" }))
    await waitFor(() => expect(keys).toHaveLength(3))
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).not.toBe(keys[0])
  })

  it("selects a unique-purpose expense account beside seeded opex", async () => {
    const posted: { account_id: string | null }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/accounts"))
          return json([expenseAccount, utilitiesAccount])
        if (url.endsWith("/api/expenses") && init?.method === "POST") {
          const body = (
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          ) as { account_id: string | null }
          posted.push(body)
          return json({
            id: "ex-util",
            doc_type: "expense",
            status: "posted",
            doc_number: "EX-1",
            period_id: null,
            party_id: null,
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
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Record expense/ })
    )
    await user.click(await screen.findByLabelText("Expense account"))
    await user.click(
      await screen.findByRole("option", { name: /6110 Utilities/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Amount"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "100")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(screen.getByRole("button", { name: "Post expense" }))
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].account_id).toBe("acc-util")
  })

  it("picks party-scoped outstanding docs and clears on party change", async () => {
    const posted: {
      party_id: string
      allocations: { document_id: string; amount: string }[]
      idempotency_key: string
    }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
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
            {
              id: "cust2",
              display_name: "Other Customer",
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
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/accounts")) return json([expenseAccount])
        if (url.includes("/api/parties/cust1/open-documents")) {
          return json([
            {
              document_id: "sale-1",
              doc_number: "SI-1",
              doc_type: "sale",
              entry_kind: "receivable",
              open_amount: "550.00",
            },
          ])
        }
        if (url.includes("/api/parties/cust2/open-documents")) return json([])
        if (url.endsWith("/api/receipts") && init?.method === "POST") {
          posted.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          if (posted.length === 1) {
            return json(
              { error: { code: "internal", message: "write failed" } },
              500
            )
          }
          return json({
            id: "cr-1",
            doc_type: "customer_receipt",
            status: "posted",
            doc_number: "CR-1",
            period_id: null,
            party_id: "cust1",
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
          })
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    const user = userEvent.setup()
    const { queryClient } = renderMoney()
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    await user.click(
      await screen.findByRole("button", { name: /Receive customer payment/ })
    )
    const party = await screen.findByLabelText(/^(Customer|Supplier)$/)
    await user.click(party)
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    expect(party).toHaveTextContent("QA Customer")
    expect(party).not.toHaveTextContent("cust1")
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const outstanding = await screen.findByLabelText("Outstanding document")
    await user.click(outstanding)
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550.00/ })
    )
    expect(outstanding).toHaveTextContent("SI-1 · open 550.00")
    expect(outstanding).not.toHaveTextContent("sale-1")
    expect(screen.getByLabelText("Allocation amount")).toHaveValue("550.00")
    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await user.clear(screen.getByLabelText("Allocation amount"))
    await user.type(screen.getByLabelText("Allocation amount"), "600")
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(posted).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(
      await screen.findByRole("option", { name: "Other Customer" })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(screen.getByLabelText("Outstanding document")).not.toHaveTextContent(
      "SI-1"
    )
    expect(screen.getByLabelText("Allocation amount")).toHaveValue("")
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.click(await screen.findByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550.00/ })
    )
    await user.clear(screen.getByLabelText("Cash QAR"))
    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    const post = screen.getByRole("button", { name: "Post receipt" })
    await user.click(post)
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0]).toMatchObject({
      party_id: "cust1",
      allocations: [{ document_id: "sale-1", amount: "550.00" }],
    })
    await user.click(post)
    await waitFor(() => expect(posted).toHaveLength(2))
    expect(posted[1].idempotency_key).toBe(posted[0].idempotency_key)
    expect(
      await screen.findByRole("link", { name: "View posted document" })
    ).toHaveAttribute("href", "/documents/cr-1")
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: businessQueryKey(["documents"]),
    })
  })
})

describe("MoneyWorkspace hosted receipt lifetime", () => {
  it("abandons a discarded receipt draft and starts deposits clean", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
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
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.includes("/open-documents")) return json([])
        return json([])
      })
    )
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Receive customer payment/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Receive customer payment" })
    ).toBeInTheDocument()
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "100")

    // Explicit Discard abandons the hosted draft with the sheet.
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.getByRole("alertdialog")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Discard" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )

    await user.click(
      await screen.findByRole("button", { name: /Receive customer payment/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Choose customer" })
    ).toBeInTheDocument()
    expect(
      screen.getByLabelText(/^(Customer|Supplier)$/)
    ).not.toHaveTextContent("QA Customer")
    expect(screen.queryByLabelText("Cash QAR")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )

    // Another customer action never inherits the abandoned draft.
    await user.click(
      await screen.findByRole("button", { name: /Take customer deposit/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Take customer deposit" })
    ).toBeInTheDocument()
    expect(
      screen.getByLabelText(/^(Customer|Supplier)$/)
    ).not.toHaveTextContent("QA Customer")
  })
})

describe("MoneyWorkspace responsive task lifetime", () => {
  const historicReadiness = {
    ...foundationDateReadiness("2026-01-15"),
    can_post_historical: true,
    historical_posting_enabled: true,
  }

  function receiptDoc(id: string, docNumber: string, partyId: string) {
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

  it("round-trips a receipt task at entry, payment, review and pending", async () => {
    const receiptPosts: {
      idempotency_key: string
      period_id: string
      party_id: string
      settlements: {
        method: string
        amount: string
        cash_session_id?: string | null
        terminal_reference?: string | null
      }[]
      allocations: { document_id: string; amount: string }[]
    }[] = []
    const receiptGates: ReturnType<typeof deferred<Response>>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(historicReadiness)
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
          const gate = deferred<Response>()
          receiptGates.push(gate)
          return gate.promise
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    installViewport(1440)
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Receive customer payment/ })
    )
    expect(
      screen.getByRole("dialog", { name: "Receive customer payment" })
    ).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText("Transaction date"), {
      target: { value: "2026-01-10" },
    })
    await user.type(
      await screen.findByLabelText("Reason for earlier date"),
      "Late counter record"
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))

    async function expectEntryRetained() {
      expect(
        screen.getByRole("dialog", { name: "Receive customer payment" })
      ).toBeInTheDocument()
      expect(screen.getByLabelText("Transaction date")).toHaveValue(
        "2026-01-10"
      )
      expect(screen.getByLabelText("Reason for earlier date")).toHaveValue(
        "Late counter record"
      )
      expect(screen.getByLabelText("Period")).toHaveTextContent("January")
      expect(screen.getByLabelText(/^(Customer|Supplier)$/)).toHaveTextContent(
        "QA Customer"
      )
    }
    await resizeViewport(390)
    await expectEntryRetained()
    await resizeViewport(1440)
    await expectEntryRetained()

    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Bank transfer QAR"), "550")
    await user.click(screen.getByLabelText("Open cash session"))
    await user.click(
      await screen.findByRole("option", { name: /Open · 100\.00/ })
    )
    await user.click(screen.getByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550\.00/ })
    )
    async function expectPaymentRetained() {
      expect(screen.getByLabelText("Bank transfer QAR")).toHaveValue("550")
      expect(screen.getByLabelText("Open cash session")).toHaveTextContent(
        /Open · 100\.00/
      )
      expect(screen.getByLabelText("Outstanding document")).toHaveTextContent(
        "SI-1 · open 550.00"
      )
      expect(screen.getByLabelText("Allocation amount")).toHaveValue("550.00")
    }
    await resizeViewport(390)
    await expectPaymentRetained()
    await resizeViewport(1440)
    await expectPaymentRetained()

    await user.click(screen.getByRole("button", { name: "Continue" }))
    async function expectReviewRetained() {
      expect(
        await screen.findByRole("heading", { name: "Review payment" })
      ).toBeInTheDocument()
      expect(screen.getByText("2026-01-10")).toBeInTheDocument()
      expect(screen.getByText("550.00 to SI-1")).toBeInTheDocument()
    }
    await expectReviewRetained()
    await resizeViewport(390)
    await expectReviewRetained()
    await resizeViewport(1440)
    await expectReviewRetained()

    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    async function expectPendingLocked() {
      const pendingButton = await screen.findByRole("button", {
        name: /Posting/,
      })
      expect(pendingButton).toBeDisabled()
      await user.click(screen.getByRole("button", { name: "Close" }))
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
      expect(
        screen.getByRole("dialog", { name: "Receive customer payment" })
      ).toBeInTheDocument()
      await user.click(pendingButton)
      expect(receiptPosts).toHaveLength(1)
    }
    await expectPendingLocked()
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    const firstKey = receiptPosts[0].idempotency_key
    expect(firstKey).toMatch(/^mo-/)
    await resizeViewport(390)
    await expectPendingLocked()
    await resizeViewport(1440)
    await expectPendingLocked()

    receiptGates[0].resolve(json(receiptDoc("cr-1", "CR-1", "cust1")))
    expect(await screen.findByText("Posted CR-1")).toBeInTheDocument()
    expect(
      await screen.findByRole("link", { name: "View posted document" })
    ).toHaveAttribute("href", "/documents/cr-1")
    expect(receiptPosts).toHaveLength(1)
    expect(receiptPosts[0]).toEqual({
      period_id: "per1",
      party_id: "cust1",
      settlements: [{ method: "bank_transfer", amount: "550.00" }],
      allocations: [{ document_id: "sale-1", amount: "550.00" }],
      transaction_date: "2026-01-10",
      backdate_reason: "Late counter record",
      idempotency_key: firstKey,
    })
    await resizeViewport(390)
    expect(await screen.findByText("Posted CR-1")).toBeInTheDocument()
    await resizeViewport(1440)
    expect(await screen.findByText("Posted CR-1")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Start another" }))
    expect(
      await screen.findByRole("heading", { name: "Choose customer" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Transaction date")).toHaveValue("2026-01-15")
    expect(
      screen.queryByLabelText("Reason for earlier date")
    ).not.toBeInTheDocument()
    expect(
      screen.getByLabelText(/^(Customer|Supplier)$/)
    ).not.toHaveTextContent("QA Customer")
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "200")
    await user.click(screen.getByLabelText("Open cash session"))
    await user.click(
      await screen.findByRole("option", { name: /Open · 100\.00/ })
    )
    await user.type(screen.getByLabelText("Card terminal QAR"), "100")
    await user.type(screen.getByLabelText("Terminal reference"), "T-9")
    await user.type(screen.getByLabelText("Bank transfer QAR"), "250")
    await user.click(screen.getByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("550.00 to SI-1")).toBeInTheDocument()
    await resizeViewport(390)
    expect(await screen.findByText("550.00 to SI-1")).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Review payment" })
    ).toBeInTheDocument()
    await resizeViewport(1440)
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(2))
    const secondKey = receiptPosts[1].idempotency_key
    expect(secondKey).toMatch(/^mo-/)
    expect(secondKey).not.toBe(firstKey)
    expect(receiptPosts[1]).toEqual({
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
      idempotency_key: secondKey,
    })
    receiptGates[1].resolve(json(receiptDoc("cr-2", "CR-2", "cust1")))
    expect(await screen.findByText("Posted CR-2")).toBeInTheDocument()
  })

  it("rejects a resized receipt late and retries the identical command", async () => {
    const receiptPosts: {
      idempotency_key: string
      period_id: string
      party_id: string
      settlements: {
        method: string
        amount: string
        cash_session_id?: string | null
        terminal_reference?: string | null
      }[]
      allocations: { document_id: string; amount: string }[]
    }[] = []
    const receiptGates: ReturnType<typeof deferred<Response>>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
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
        if (url.endsWith("/api/cash-sessions")) return json([])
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
          const gate = deferred<Response>()
          receiptGates.push(gate)
          return gate.promise
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    installViewport(1440)
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Receive customer payment/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "550")
    await user.click(screen.getByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("550.00 to SI-1")).toBeInTheDocument()

    await resizeViewport(390)
    expect(
      screen.getByRole("dialog", { name: "Receive customer payment" })
    ).toBeInTheDocument()
    expect(await screen.findByText("550.00 to SI-1")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    await resizeViewport(1440)
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()

    receiptGates[0].reject(new Error("write failed"))
    // The real HTTP layer normalizes transport errors, not raw fetch messages.
    expect(
      await screen.findByText(
        "Service unavailable. Check connection and retry."
      )
    ).toBeInTheDocument()
    expect(await screen.findByText("Payment outcome unknown")).toBeVisible()
    // Transport failure does not authorize editing. Retain owner values and
    // visible frozen review while local Back/Close stay locked across resizes.
    function expectOriginalRecoveryFacts() {
      const review = within(
        screen.getByRole("region", { name: "Review before post" })
      )
      expect(
        screen.getByRole("heading", { name: "Review payment" })
      ).toBeVisible()
      expect(
        screen.getByRole("dialog", { name: "Receive customer payment" })
      ).toBeVisible()
      expect(screen.getByText("Payment outcome unknown")).toBeVisible()
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
      expect(review.getByText("QA Customer")).toBeVisible()
      expect(review.getByText("January 2026-01-01")).toBeVisible()
      expect(
        review.getByText("Today in Qatar at posting (server default)")
      ).toBeVisible()
      expect(review.getByText("550.00 to SI-1")).toBeVisible()
      expect(review.getByText("Tender").parentElement).toBeVisible()
      expect(review.getByText("Tender").parentElement).toHaveTextContent(
        "550.00"
      )
      // Existing transparent observer reads committed public child props;
      // inactive entry panels remain unmounted, never used for interaction.
      expect(observedPaymentDraft).toEqual({
        settlement: {
          cash: "550",
          card: "",
          terminal_reference: "",
          bank: "",
          on_account: "",
          cash_session_id: "",
        },
        allocationDocumentId: "sale-1",
        allocationAmount: "550.00",
      })
    }
    expect(receiptPosts[0]).toEqual({
      period_id: "per1",
      party_id: "cust1",
      settlements: [
        { method: "cash", amount: "550.00", cash_session_id: null },
      ],
      allocations: [{ document_id: "sale-1", amount: "550.00" }],
      idempotency_key: expect.stringMatching(/^mo-/),
    })
    expectOriginalRecoveryFacts()
    expect(screen.getByRole("button", { name: "Post receipt" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Back" }))
    await user.click(screen.getByRole("button", { name: "Close" }))
    expectOriginalRecoveryFacts()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Cash QAR")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Allocation amount")).not.toBeInTheDocument()
    for (const width of [390, 1440]) {
      await resizeViewport(width)
      expectOriginalRecoveryFacts()
      expect(screen.getByRole("button", { name: "Post receipt" })).toBeEnabled()
      expect(receiptPosts).toHaveLength(1)
    }

    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
    expectOriginalRecoveryFacts()
    await waitFor(() => expect(receiptPosts).toHaveLength(2))
    expect(receiptPosts[1]).toEqual(receiptPosts[0])
    expect(receiptPosts[1].idempotency_key).toMatch(/^mo-/)
    receiptGates[1].resolve(json(receiptDoc("cr-1", "CR-1", "cust1")))
    expect(await screen.findByText("Posted CR-1")).toBeInTheDocument()
    expect(
      screen.queryByText("Payment outcome unknown")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Post receipt" })
    ).not.toBeInTheDocument()
    expect(receiptPosts).toHaveLength(2)
  })

  it("keeps a supplier payment task across both resize directions", async () => {
    const paymentPosts: { idempotency_key: string }[] = []
    const paymentGates: ReturnType<typeof deferred<Response>>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) {
          return json([
            {
              id: "sup1",
              display_name: "QA Supplier",
              is_customer: false,
              is_supplier: true,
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
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.includes("/open-documents"))
          return json([
            {
              document_id: "bill-1",
              doc_number: "BILL-1",
              doc_type: "bill",
              entry_kind: "payable",
              open_amount: "300.00",
            },
          ])
        if (url.endsWith("/api/payments") && init?.method === "POST") {
          paymentPosts.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          const gate = deferred<Response>()
          paymentGates.push(gate)
          return gate.promise
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    installViewport(1440)
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Pay supplier/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText("Supplier"))
    await user.click(await screen.findByRole("option", { name: "QA Supplier" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Cash QAR"), "300")
    await user.click(screen.getByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /BILL-1 · open 300\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "Review payment" })
    ).toBeInTheDocument()
    expect(screen.getByText("300.00 to BILL-1")).toBeInTheDocument()

    await resizeViewport(390)
    expect(
      screen.getByRole("dialog", { name: "Pay supplier" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Review payment" })
    ).toBeInTheDocument()
    expect(screen.getByText("300.00 to BILL-1")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Post payment" }))
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
    await waitFor(() => expect(paymentPosts).toHaveLength(1))
    expect(paymentPosts[0].idempotency_key).toMatch(/^mo-/)
    await resizeViewport(1440)
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(paymentPosts).toHaveLength(1)

    paymentGates[0].resolve(
      json({
        ...receiptDoc("sp-1", "SP-1", "sup1"),
        doc_type: "supplier_payment",
      })
    )
    expect(await screen.findByText("Posted SP-1")).toBeInTheDocument()
    expect(paymentPosts).toHaveLength(1)
  })

  it("keeps an expense controlled step across both resize directions", async () => {
    const expensePosts: { idempotency_key: string }[] = []
    const expenseGates: ReturnType<typeof deferred<Response>>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/cash-sessions")) return json([])
        if (url.endsWith("/api/accounts"))
          return json([expenseAccount, utilitiesAccount])
        if (url.endsWith("/api/expenses") && init?.method === "POST") {
          expensePosts.push(
            typeof init.body === "string" ? JSON.parse(init.body) : {}
          )
          const gate = deferred<Response>()
          expenseGates.push(gate)
          return gate.promise
        }
        return json({ error: { code: "not_found", message: url } }, 404)
      })
    )
    installViewport(1440)
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Record expense/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Amount"), "100")
    await user.click(screen.getByLabelText("Expense account"))
    await user.click(
      await screen.findByRole("option", { name: /6100 Operating expense/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(await screen.findByLabelText("Cash QAR"), "100")
    await resizeViewport(390)
    expect(
      screen.getByRole("dialog", { name: "Record expense" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Expense payment" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Cash QAR")).toHaveValue("100")

    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "Review expense" })
    ).toBeInTheDocument()
    await resizeViewport(1440)
    expect(
      screen.getByRole("dialog", { name: "Record expense" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Review expense" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Post expense" }))
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
    await waitFor(() => expect(expensePosts).toHaveLength(1))
    expect(expensePosts[0].idempotency_key).toMatch(/^ex-/)
    expenseGates[0].resolve(
      json({ ...receiptDoc("ex-1", "EX-1", "cust1"), doc_type: "expense" })
    )
    expect(await screen.findByText("Expense posted")).toBeInTheDocument()
    expect(expensePosts).toHaveLength(1)
  })

  it("keeps a card settlement controlled step and values across resize", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness("2026-01-15"))
        const url = input
        if (url.endsWith("/api/parties")) return json([])
        if (url.endsWith("/api/periods") || url.endsWith("/api/periods/open"))
          return json([
            {
              id: "per1",
              name: "January",
              starts_on: "2026-01-01",
              ends_on: "2026-01-31",
            },
          ])
        if (url.endsWith("/api/cash-sessions")) return json([])
        return json([])
      })
    )
    installViewport(390)
    const user = userEvent.setup()
    renderMoney()
    await user.click(
      await screen.findByRole("button", { name: /Settle card receipts/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.type(screen.getByLabelText("Clearing amount"), "100")
    await user.clear(screen.getByLabelText("Fee amount"))
    await user.type(screen.getByLabelText("Fee amount"), "2.50")
    await user.type(screen.getByLabelText("Bank amount"), "97.50")
    await user.type(screen.getByLabelText("Terminal reference"), "T-1")
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      await screen.findByRole("heading", { name: "Review card settlement" })
    ).toBeInTheDocument()
    await resizeViewport(1440)
    expect(
      screen.getByRole("dialog", { name: "Settle card receipts" })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("heading", { name: "Review card settlement" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Clearing amount")).toHaveValue("100")
    expect(screen.getByLabelText("Fee amount")).toHaveValue("2.50")
    expect(screen.getByLabelText("Bank amount")).toHaveValue("97.50")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("T-1")
    await resizeViewport(390)
    expect(screen.getByLabelText("Clearing amount")).toHaveValue("100")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("T-1")
  })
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
      await screen.findByRole("button", { name: /Receive customer payment/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Choose customer" })
    ).toBeInTheDocument()
  }

  async function fillPeriodParty(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByLabelText("Period"))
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
    fireEvent.change(screen.getByLabelText("Transaction date"), {
      target: { value: date },
    })
    await user.type(
      await screen.findByLabelText("Reason for earlier date"),
      reason
    )
    await fillPeriodParty(user)
    await user.type(screen.getByLabelText("Bank transfer QAR"), "550")
    await user.click(screen.getByLabelText("Open cash session"))
    await user.click(await screen.findByRole("option", { name: till }))
    await user.click(screen.getByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("550.00 to SI-1")).toBeInTheDocument()
    expect(screen.getByText(date)).toBeInTheDocument()
  }

  async function fillMixedToReview(
    user: ReturnType<typeof userEvent.setup>,
    { till }: { till: RegExp }
  ) {
    await openReceiptEntry(user)
    await fillPeriodParty(user)
    await user.type(screen.getByLabelText("Cash QAR"), "200")
    await user.click(screen.getByLabelText("Open cash session"))
    await user.click(await screen.findByRole("option", { name: till }))
    await user.type(screen.getByLabelText("Card terminal QAR"), "100")
    await user.type(screen.getByLabelText("Terminal reference"), "T-9")
    await user.type(screen.getByLabelText("Bank transfer QAR"), "250")
    await user.click(screen.getByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("550.00 to SI-1")).toBeInTheDocument()
  }

  async function expectFreshEntry(user: ReturnType<typeof userEvent.setup>) {
    await openReceiptEntry(user)
    await waitFor(() =>
      expect(screen.getByLabelText("Transaction date")).toHaveValue(
        "2026-01-15"
      )
    )
    expect(
      screen.queryByLabelText("Reason for earlier date")
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Period")).toHaveTextContent("Open period")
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
    expect(screen.getByLabelText("Open cash session")).toHaveTextContent(
      "Open till"
    )
    expect(screen.getByLabelText("Outstanding document")).toHaveTextContent(
      "Party-scoped open document"
    )
    expect(screen.getByLabelText("Allocation amount")).toHaveValue("")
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
    observedMoneySubmit = null
    act(() => sessionRuntime.adopt(sessionOwnerA, true))
    const user = userEvent.setup()
    const { generationClient } = renderBoundaryMoney()
    const clientA = generationClient()
    await fillHistoricalToReview(user, {
      date: "2026-01-10",
      reason: "A late record",
      till: /Open · 100\.00/,
    })
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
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
    await user.click(screen.getByLabelText("Open cash session"))
    await user.click(
      await screen.findByRole("option", { name: /Open · 250\.00/ })
    )
    await user.type(screen.getByLabelText("Card terminal QAR"), "100")
    await user.type(screen.getByLabelText("Terminal reference"), "T-9")
    await user.type(screen.getByLabelText("Bank transfer QAR"), "250")
    await user.click(screen.getByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("550.00 to SI-1")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    expect(
      await screen.findByRole("button", { name: /Posting/ })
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
      receiptGates[0].resolve(json(postedReceipt("cr-a", "CR-A", "cust1")))
    })
    // B stays locked on its own pending post; A settles nothing into B:
    // no terminal, no error, no toast, no repost, no cache insertion.
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(screen.queryByText("Posted CR-A")).not.toBeInTheDocument()
    expect(screen.queryByText("write failed")).not.toBeInTheDocument()
    expect(successToast).not.toHaveBeenCalled()
    expect(errorToast).not.toHaveBeenCalled()
    expect(receiptPosts).toHaveLength(postsBeforeSettle)
    expectCacheFreeOf([clientA, clientB], "cr-a")

    await act(async () => {
      receiptGates[1].resolve(json(postedReceipt("cr-b", "CR-B", "cust1")))
    })
    expect(await screen.findByText("Posted CR-B")).toBeInTheDocument()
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
    expect(successToast).toHaveBeenCalledWith("Posted CR-B")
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
    observedMoneySubmit = null
    act(() => sessionRuntime.adopt(sessionOwnerA, true))
    const user = userEvent.setup()
    const { generationClient } = renderBoundaryMoney()
    const clientA = generationClient()
    await fillMixedToReview(user, { till: /Open · 100\.00/ })
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    expect(observedMoneySubmit).not.toBeNull()
    const retainedASubmit = getObservedMoneySubmit()

    act(() => sessionRuntime.adopt(sessionOwnerB, true))
    const clientB = generationClient()
    expect(clientB).not.toBe(clientA)
    await expectFreshEntry(user)
    await user.click(screen.getByRole("button", { name: "Back" }))
    fireEvent.change(screen.getByLabelText("Transaction date"), {
      target: { value: "2026-01-12" },
    })
    await user.type(
      await screen.findByLabelText("Reason for earlier date"),
      "B late record"
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Bank transfer QAR"), "550")
    await user.click(screen.getByLabelText("Open cash session"))
    await user.click(
      await screen.findByRole("option", { name: /Open · 250\.00/ })
    )
    await user.click(screen.getByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(await screen.findByText("550.00 to SI-1")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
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
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
    expect(screen.queryByText("write failed")).not.toBeInTheDocument()
    expect(screen.queryByText("Posted CR-A")).not.toBeInTheDocument()
    expect(successToast).not.toHaveBeenCalled()
    expect(errorToast).not.toHaveBeenCalled()
    expect(receiptPosts).toHaveLength(2)
    expectCacheFreeOf([clientA, clientB], "cr-a")

    await act(async () => {
      receiptGates[1].resolve(json(postedReceipt("cr-b", "CR-B", "cust1")))
    })
    expect(await screen.findByText("Posted CR-B")).toBeInTheDocument()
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
    expect(successToast).toHaveBeenCalledWith("Posted CR-B")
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
    installViewport(1440)
    const user = userEvent.setup()
    const { generationClient } = renderBoundaryMoney()
    await fillHistoricalToReview(user, {
      date: "2026-01-10",
      reason: "Exact historical bank record",
      till: /Open · 100\.00/,
    })
    function expectOriginalReviewFacts() {
      const review = within(
        screen.getByRole("region", { name: "Review before post" })
      )
      expect(review.getByText("QA Customer")).toBeVisible()
      expect(review.getByText("550.00 to SI-1")).toBeVisible()
      expect(review.getByText("2026-01-10")).toBeVisible()
      expect(review.getByText("January 2026-01-01")).toBeVisible()
      expect(review.getByText("Exact historical bank record")).toBeVisible()
      expect(review.getByText("Tender").parentElement).toHaveTextContent(
        "550.00"
      )
      expect(review.queryByText("No party")).not.toBeInTheDocument()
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
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    expectOriginalReviewFacts()
    gates[0].reject(new Error("connection lost"))
    await screen.findByText("Payment outcome unknown")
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
    for (const width of [390, 1440]) {
      await resizeViewport(width)
      expect(
        screen.getByRole("heading", { name: "Review payment" })
      ).toBeInTheDocument()
      expect(screen.getByText("Payment outcome unknown")).toBeInTheDocument()
      expectOriginalReviewFacts()
      expect(
        screen.queryByRole("button", { name: /Posting/ })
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
      if (width === 390) {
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
        screen.getByRole("dialog", { name: "Receive customer payment" })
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
    const retry = screen.getByRole("button", { name: "Post receipt" })
    act(() => {
      fireEvent.click(retry)
      fireEvent.click(retry)
    })
    await waitFor(() => expect(receiptPosts).toHaveLength(2))
    expect(receiptPosts[1]).toEqual(original)
    expect(screen.getByRole("button", { name: /Posting/ })).toBeDisabled()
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
    await screen.findByText("Posted CR-EXACT")
    expect(
      screen.getByRole("link", { name: "View posted document" })
    ).toHaveAttribute("href", "/documents/cr-exact")
    expect(
      generationClient().getQueryData(
        businessQueryKey(["documents", "one", "cr-exact"])
      )
    ).toBeDefined()
    const sameDialog = screen.getByRole("dialog", {
      name: "Receive customer payment",
    })
    await user.click(screen.getByRole("button", { name: "Start another" }))
    expect(screen.getByLabelText("Transaction date")).toHaveValue("2026-01-15")
    expect(
      screen.getByLabelText(/^(Customer|Supplier)$/)
    ).not.toHaveTextContent("QA Customer")
    // No Close/reopen/resize: next command must use successful rotation in
    // this same open host, not a freshly mounted task's initial key.
    await fillPeriodParty(user)
    await user.type(screen.getByLabelText("Cash QAR"), "200")
    await user.click(screen.getByLabelText("Open cash session"))
    await user.click(
      await screen.findByRole("option", { name: /Open · 100\.00/ })
    )
    await user.type(screen.getByLabelText("Card terminal QAR"), "100")
    await user.type(screen.getByLabelText("Terminal reference"), "T-9")
    await user.type(screen.getByLabelText("Bank transfer QAR"), "250")
    await user.click(screen.getByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550\.00/ })
    )
    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(
      screen.getByRole("dialog", { name: "Receive customer payment" })
    ).toBe(sameDialog)
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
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
    await screen.findByText("Posted CR-NEW")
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
      await fillMixedToReview(user, { till: /Open · 100\.00/ })
      await user.click(screen.getByRole("button", { name: "Post receipt" }))
      await waitFor(() => expect(receiptPosts).toHaveLength(1))
      gates[0].resolve(response())
      await screen.findByText("Payment outcome unknown")
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
      expect(
        screen.queryByRole("button", { name: /Posting/ })
      ).not.toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: "Back" }))
      await user.click(screen.getByRole("button", { name: "Close" }))
      await user.keyboard("{Escape}")
      expect(
        screen.getByRole("dialog", { name: "Receive customer payment" })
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
      expect(screen.getByRole("button", { name: "Post receipt" })).toBeEnabled()
      await user.click(screen.getByRole("button", { name: "Post receipt" }))
      await waitFor(() => expect(receiptPosts).toHaveLength(2))
      expect(receiptPosts[1]).toEqual(receiptPosts[0])
      gates[1].resolve(
        json(postedReceipt("cr-recovered", "CR-RECOVERED", "cust1"))
      )
      await screen.findByText("Posted CR-RECOVERED")
      expect(receiptPosts).toHaveLength(2)
    }
  )

  it("task-local outcome recovery retires unknown command and late retry completion on business change", async () => {
    const fetchMock = { calls: 0 }
    const receiptPosts: MoneyFormPayload[] = []
    const gates: ReturnType<typeof deferredResponse>[] = []
    stubBoundaryReceipts(fetchMock, receiptPosts, gates)
    observedMoneySubmit = null
    act(() => sessionRuntime.adopt(sessionOwnerA, true))
    const user = userEvent.setup()
    const { generationClient } = renderBoundaryMoney()
    const clientA = generationClient()
    await fillMixedToReview(user, { till: /Open · 100\.00/ })
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(1))
    gates[0].reject(new Error("connection lost"))
    await screen.findByText("Payment outcome unknown")
    const retired = getObservedMoneySubmit()
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    await waitFor(() => expect(receiptPosts).toHaveLength(2))
    expect(receiptPosts[1]).toEqual(receiptPosts[0])
    act(() => sessionRuntime.adopt(sessionOwnerB, true))
    const clientB = generationClient()
    const callsBefore = fetchMock.calls
    expect(() => retired(receiptPosts[0])).toThrow(BusinessScopeChangedError)
    expect(fetchMock.calls).toBe(callsBefore)
    expect(
      screen.queryByText("Payment outcome unknown")
    ).not.toBeInTheDocument()
    await expectFreshEntry(user)
    await act(async () => {
      gates[1].resolve(json(postedReceipt("cr-retired", "CR-RETIRED", "cust1")))
    })
    expect(screen.queryByText("Posted CR-RETIRED")).not.toBeInTheDocument()
    expectCacheFreeOf([clientA, clientB], "cr-retired")
    expect(receiptPosts).toHaveLength(2)
    act(() => sessionRuntime.beginCheck())
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(
      screen.queryByText("Payment outcome unknown")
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
      till: /Open · 100\.00/,
    })
    await user.click(screen.getByRole("button", { name: "Post receipt" }))
    expect(
      await screen.findByRole("button", { name: /Posting/ })
    ).toBeDisabled()
    await waitFor(() => expect(receiptPosts).toHaveLength(1))

    act(() => sessionRuntime.beginCheck())
    const clientAfterClear = generationClient()
    expect(clientAfterClear).not.toBe(clientA)
    expect(
      screen.getByRole("region", { name: "Money actions" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Posting/ })
    ).not.toBeInTheDocument()

    await act(async () => {
      receiptGates[0].resolve(json(postedReceipt("cr-a", "CR-A", "cust1")))
    })
    expect(screen.queryByText("Posted CR-A")).not.toBeInTheDocument()
    expect(screen.queryByText("write failed")).not.toBeInTheDocument()
    expect(receiptPosts).toHaveLength(1)
    expectCacheFreeOf([clientA, clientAfterClear], "cr-a")
  })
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
      await screen.findByRole("button", { name: /Receive customer payment/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Receive customer payment" })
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

    fireEvent.change(screen.getByLabelText("Transaction date"), {
      target: { value: "2026-01-15" },
    })
    // January selected first; failed parties sole remaining entry prerequisite.
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    expect(screen.getByLabelText("Period")).toHaveTextContent("January")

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
    expect(screen.getByLabelText("Transaction date")).toHaveValue("2026-01-15")
    expect(screen.getByLabelText("Period")).toHaveTextContent("January")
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
      await screen.findByRole("button", { name: /Receive customer payment/ })
    )
    expect(
      await screen.findByRole("heading", { name: "Receive customer payment" })
    ).toBeInTheDocument()
    await user.click(await screen.findByLabelText("Period"))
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
      await screen.findByRole("heading", { name: "Payment and allocation" })
    ).toBeInTheDocument()

    // Failed fetch is not deletion. Empty chooser inspected through Base UI.
    await expectEmptyOpenChooser(
      user,
      /^Outstanding document$/,
      "Party-scoped open document"
    )
    expect(
      screen.getByText(
        "Enter a positive payment, card reference if needed, and an allocation within the outstanding amount."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText("Outstanding documents could not be loaded")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Retry outstanding documents" })
    ).toBeEnabled()
    expect(
      screen.queryByText("No outstanding documents. Allocation is optional.")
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
    await user.click(
      screen.getByRole("button", { name: "Retry outstanding documents" })
    )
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
    await user.click(screen.getByLabelText("Outstanding document"))
    const recoveredDocumentOption = await waitFor(() => {
      const trigger = screen.getByLabelText("Outstanding document")
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      const controls = trigger.getAttribute("aria-controls") ?? ""
      expect(controls).not.toBe("")
      const listbox = document.getElementById(controls)
      expect(listbox).not.toBeNull()
      expect(listbox).toBeVisible()
      expect(listbox?.getAttribute("role")).toBe("listbox")
      const option = within(listbox as HTMLElement).getByRole("option", {
        name: /SI-1 · open 550\.00/,
      })
      expect(option).toBeVisible()
      return option
    })
    await user.click(recoveredDocumentOption)
    expect(screen.getByLabelText("Outstanding document")).toHaveTextContent(
      "SI-1 · open 550.00"
    )
    expect(screen.getByLabelText("Allocation amount")).toHaveValue("550.00")

    // Selected party and current task identity retained; zero mutations.
    expect(
      screen.getByRole("heading", { name: "Receive customer payment" })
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
        screen.getByRole("button", { name: /Receive customer payment/ })
      )
      await user.click(await screen.findByLabelText("Period"))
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
          screen.getByText("Loading outstanding documents…")
        ).toBeInTheDocument()
        expect(
          screen.queryByText(
            "No outstanding documents. Allocation is optional."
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
            : "No outstanding documents. Allocation is optional."
        )
      ).toBeInTheDocument()
      await expectEmptyOpenChooser(
        user,
        kind === "parties" ? /^(Customer|Supplier)$/ : /^Outstanding document$/,
        kind === "parties" ? "Choose customer" : "Party-scoped open document"
      )
      if (kind === "outstanding documents") {
        expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("10.01")
        expect(screen.getByLabelText("Terminal reference")).toHaveValue(
          "T-KEEP"
        )
        expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
      } else {
        expect(screen.getByLabelText("Period")).toHaveTextContent("January")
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
      screen.getByRole("button", { name: /Receive customer payment/ })
    )
    await user.click(await screen.findByLabelText("Period"))
    await user.click(await screen.findByRole("option", { name: /January/ }))
    await user.click(screen.getByLabelText(/^(Customer|Supplier)$/))
    await user.click(await screen.findByRole("option", { name: "QA Customer" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await user.type(screen.getByLabelText("Card terminal QAR"), "550.01")
    await user.type(screen.getByLabelText("Terminal reference"), "T-KEEP")
    await user.click(screen.getByLabelText("Outstanding document"))
    await user.click(
      await screen.findByRole("option", { name: /SI-1 · open 550\.00/ })
    )
    await user.clear(screen.getByLabelText("Allocation amount"))
    await user.type(screen.getByLabelText("Allocation amount"), "5.01")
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
        screen.getByRole("heading", { name: "Payment and allocation" })
      ).toBeVisible()
      expect(
        screen.getByText("Outstanding documents could not be loaded")
      ).toBeVisible()
      expect(
        screen.queryByText(
          "Outstanding document is no longer available. Choose another document."
        )
      ).not.toBeInTheDocument()
      expect(screen.getByLabelText("Outstanding document")).toHaveTextContent(
        "SI-1 · open 550.00"
      )
      expect(screen.getByLabelText("Allocation amount")).toHaveValue("5.01")
      expect(screen.getByLabelText("Card terminal QAR")).toHaveValue("550.01")
      expect(screen.getByLabelText("Terminal reference")).toHaveValue("T-KEEP")
    })
    const documentUpdates =
      queryClient.getQueryState(docsKey)?.dataUpdateCount ?? 0
    const retryStart = audited.length
    fail = false
    await user.click(
      screen.getByRole("button", { name: "Retry outstanding documents" })
    )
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
    expect(screen.getByLabelText("Allocation amount")).toHaveValue("5.01")
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText(/^(Customer|Supplier)$/)).toHaveTextContent(
      "QA Customer"
    )
    expect(screen.getByLabelText("Period")).toHaveTextContent("January")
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
    expect(screen.getByLabelText("Allocation amount")).toHaveValue("5.01")
    expect(screen.getByLabelText("Terminal reference")).toHaveValue("T-KEEP")
    expectCleanLedger(audited, violations)
  })
})
